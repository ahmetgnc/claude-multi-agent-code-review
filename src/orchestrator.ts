import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Options, SDKMessage, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import { ReviewReportSchema, ReviewReportJSONSchema } from './types/index.js';
import type { ReviewReport } from './types/index.js';
import { subagents } from './agents/index.js';
import { buildOrchestratorPrompt } from './prompts/index.js';
import { mcpServersConfig, mcpAllowedTools } from './config/mcp.config.js';
import {
  logger,
  RateLimiter,
  ReviewError,
  ErrorCodes,
  withRetry,
  withTimeout,
  formatError
} from './utils/index.js';
import type { RateLimiterConfig } from './utils/index.js';
import { logReviewStart, logReviewComplete, logReviewError } from './utils/logger.js';

/**
 * Orchestrator configuration options
 */
export interface OrchestratorOptions {
  /** Model id. Defaults to process.env.ANTHROPIC_MODEL (never hardcoded). */
  model?: string;
  /** Working directory containing .claude/skills. Defaults to PROJECT_ROOT or process.cwd(). */
  projectRoot?: string;
  /** Maximum orchestrator turns for multi-agent coordination. */
  maxTurns?: number;
  /** Timeout for a single review attempt in milliseconds. */
  timeoutMs?: number;
  /** Total attempts for a review (retry with exponential backoff). */
  maxRetries?: number;
  /** Base delay for retry backoff in milliseconds. */
  retryDelayMs?: number;
  /** Estimated tokens per review, used by the rate limiter. */
  estimatedTokens?: number;
  /** Custom rate limits (merged with defaults). */
  rateLimits?: Partial<RateLimiterConfig>;
}

type ResolvedOptions = Required<Omit<OrchestratorOptions, 'rateLimits'>>;

const DEFAULT_OPTIONS: Omit<ResolvedOptions, 'model' | 'projectRoot'> = {
  maxTurns: 40,
  timeoutMs: 20 * 60 * 1000,
  maxRetries: 2,
  retryDelayMs: 2000,
  estimatedTokens: 50_000
};

/** Version tag reported for each subagent in the report metadata */
const AGENT_VERSION = '1.0.0';

/**
 * Tools the orchestrator session may use (pre-approved, everything else is denied):
 * - Task: spawns the subagents
 * - MCP tools derived from the connected GitHub and ESLint servers
 * - Tools required by the subagents (each subagent is further restricted by its own `tools` list)
 */
export const ORCHESTRATOR_ALLOWED_TOOLS: string[] = [
  ...new Set([
    'Task',
    ...mcpAllowedTools,
    ...Object.values(subagents).flatMap(agent => agent.tools ?? [])
  ])
];

/**
 * Recalculate the report summary from the aggregated file reviews so the numbers
 * are always consistent with the findings (the model's own arithmetic is not trusted).
 *
 * overallScore = average over files of (0.6 * code quality score + 0.4 * coverage estimate)
 */
export function calculateSummary(fileReviews: ReviewReport['fileReviews']): ReviewReport['summary'] {
  const totalFiles = fileReviews.length;

  const overallScore = totalFiles === 0
    ? 0
    : Math.round(
        fileReviews.reduce(
          (sum, r) => sum + 0.6 * r.codeQuality.overallScore + 0.4 * r.testCoverage.coverageEstimate,
          0
        ) / totalFiles
      );

  const criticalIssues = fileReviews.reduce(
    (sum, r) => sum + r.codeQuality.issues.filter(i => i.severity === 'critical').length,
    0
  );

  const highPriorityTests = fileReviews.reduce(
    (sum, r) =>
      sum + r.testCoverage.untestedPaths.filter(p => p.priority === 'critical' || p.priority === 'high').length,
    0
  );

  const refactoringOpportunities = fileReviews.reduce(
    (sum, r) => sum + r.refactorings.suggestions.length,
    0
  );

  return { totalFiles, overallScore, criticalIssues, highPriorityTests, refactoringOpportunities };
}

/**
 * Main Code Review Orchestrator
 * Coordinates subagents to analyze pull requests and generate comprehensive reports
 */
export class CodeReviewOrchestrator {
  private readonly options: ResolvedOptions;
  private readonly rateLimiter: RateLimiter;

  constructor(options: OrchestratorOptions = {}) {
    const model = options.model ?? process.env.ANTHROPIC_MODEL;
    if (!model) {
      throw new ReviewError(
        'ANTHROPIC_MODEL environment variable is required (e.g. claude-sonnet-5-5)',
        ErrorCodes.INVALID_CONFIG
      );
    }

    const { rateLimits, ...overrides } = options;
    this.options = {
      ...DEFAULT_OPTIONS,
      ...stripUndefined(overrides),
      model,
      projectRoot: options.projectRoot ?? process.env.PROJECT_ROOT ?? process.cwd()
    };
    this.rateLimiter = new RateLimiter(rateLimits);
  }

  /** Effective configuration (useful for diagnostics and tests) */
  getConfig(): Readonly<ResolvedOptions> {
    return this.options;
  }

  /** Rate limiter status (useful for diagnostics and tests) */
  getRateLimiterStatus(): ReturnType<RateLimiter['getStatus']> {
    return this.rateLimiter.getStatus();
  }

  /**
   * Review a pull request using parallel subagent analysis
   * @param owner - Repository owner
   * @param repo - Repository name
   * @param prNumber - Pull request number
   * @returns Complete review report
   */
  async reviewPullRequest(
    owner: string,
    repo: string,
    prNumber: number
  ): Promise<ReviewReport> {
    const startTime = Date.now();
    logReviewStart(owner, repo, prNumber);

    try {
      const report = await withRetry(
        () => this.runAttempt(owner, repo, prNumber),
        this.options.maxRetries,
        this.options.retryDelayMs
      );

      // Trusted values come from the code, not the model
      const finalReport: ReviewReport = {
        ...report,
        pullRequest: { owner, repo, number: prNumber },
        summary: calculateSummary(report.fileReviews),
        metadata: {
          analyzedAt: new Date().toISOString(),
          duration: Date.now() - startTime,
          agentVersions: Object.fromEntries(Object.keys(subagents).map(name => [name, AGENT_VERSION]))
        }
      };

      logReviewComplete(owner, repo, prNumber, finalReport.summary.overallScore, finalReport.metadata.duration);
      return finalReport;
    } catch (error) {
      logReviewError(owner, repo, prNumber, error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }

  /**
   * One review attempt: rate limited and bounded by a timeout.
   */
  private async runAttempt(owner: string, repo: string, prNumber: number): Promise<ReviewReport> {
    const abortController = new AbortController();
    let actualTokens: number | undefined;

    await this.rateLimiter.acquire(this.options.estimatedTokens);
    try {
      return await withTimeout(
        async () => {
          const { report, tokens } = await this.runQuery(owner, repo, prNumber, abortController);
          actualTokens = tokens;
          return report;
        },
        this.options.timeoutMs,
        `Review of ${owner}/${repo}#${prNumber} timed out after ${this.options.timeoutMs}ms`
      );
    } catch (error) {
      // Stop the underlying agent process so a timed-out attempt does not keep running
      abortController.abort();
      logger.warn('Review attempt failed', { error: formatError(error) });
      throw error;
    } finally {
      this.rateLimiter.release(actualTokens);
    }
  }

  /**
   * Run the orchestrator agent with the Claude Agent SDK and validate its structured output.
   */
  private async runQuery(
    owner: string,
    repo: string,
    prNumber: number,
    abortController: AbortController
  ): Promise<{ report: ReviewReport; tokens: number }> {
    const queryOptions: Options = {
      model: this.options.model,
      cwd: this.options.projectRoot,
      // Load project settings so subagents can use the Skills in .claude/skills/
      settingSources: ['project'],
      mcpServers: mcpServersConfig,
      agents: subagents,
      allowedTools: ORCHESTRATOR_ALLOWED_TOOLS,
      // Non-interactive (CI/CD): never prompt; anything not pre-approved in allowedTools is denied
      permissionMode: 'dontAsk',
      maxTurns: this.options.maxTurns,
      outputFormat: {
        type: 'json_schema',
        schema: ReviewReportJSONSchema
      },
      abortController
    };

    const invokedAgents = new Set<string>();
    let result: SDKResultMessage | undefined;

    for await (const message of query({
      prompt: buildOrchestratorPrompt(owner, repo, prNumber),
      options: queryOptions
    })) {
      this.logMessage(message, invokedAgents);
      if (message.type === 'result') {
        result = message;
      }
    }

    const missingAgents = Object.keys(subagents).filter(name => !invokedAgents.has(name));
    if (missingAgents.length > 0) {
      logger.warn('Not all subagents were invoked', { missingAgents });
    }

    if (!result) {
      throw new ReviewError('Agent finished without a result message', ErrorCodes.AGENT_FAILED);
    }

    if (result.subtype !== 'success') {
      const code = result.subtype === 'error_max_structured_output_retries'
        ? ErrorCodes.STRUCTURED_OUTPUT_FAILED
        : ErrorCodes.AGENT_FAILED;
      throw new ReviewError(`Orchestrator agent failed: ${result.subtype}`, code, {
        subtype: result.subtype,
        turns: result.num_turns
      });
    }

    const validation = ReviewReportSchema.safeParse(result.structured_output);
    if (!validation.success) {
      throw new ReviewError(
        'Structured output does not match the ReviewReport schema',
        ErrorCodes.VALIDATION_FAILED,
        { issues: validation.error.issues.slice(0, 10) }
      );
    }

    logger.info('Final report passed Zod validation', {
      files: validation.data.fileReviews.length,
      turns: result.num_turns,
      costUsd: result.total_cost_usd
    });

    const tokens = (result.usage.input_tokens ?? 0) + (result.usage.output_tokens ?? 0);
    return { report: validation.data, tokens };
  }

  /**
   * Log MCP connections, subagent (Task) invocations and tool usage for observability.
   */
  private logMessage(message: SDKMessage, invokedAgents: Set<string>): void {
    if (message.type === 'system' && message.subtype === 'init') {
      for (const server of message.mcp_servers) {
        const level = server.status === 'connected' ? 'info' : 'warn';
        logger.log(level, `MCP server ${server.name}: ${server.status}`);
      }
      logger.debug('Session initialized', { skills: message.skills, agents: message.agents });
      return;
    }

    if (message.type === 'result' && message.permission_denials.length > 0) {
      logger.warn('Tool calls were denied by the permission policy', {
        denied: message.permission_denials.map(d => d.tool_name)
      });
      return;
    }

    if (message.type !== 'assistant') return;

    const scope = message.parent_tool_use_id ? 'subagent' : 'orchestrator';
    for (const block of message.message.content) {
      if (block.type !== 'tool_use') continue;
      const input = (block.input ?? {}) as Record<string, unknown>;

      if (block.name === 'Task') {
        const agentName = String(input.subagent_type ?? 'unknown');
        invokedAgents.add(agentName);
        logger.info(`Task tool -> spawning subagent "${agentName}"`, { description: input.description });
      } else if (block.name === 'Skill') {
        logger.info(`[${scope}] Skill invoked: ${String(input.skill ?? input.command ?? '')}`);
      } else {
        logger.debug(`[${scope}] Tool used: ${block.name}`);
      }
    }
  }
}

/**
 * Alias matching the course instructions: `import { Orchestrator } from './orchestrator.js'`
 */
export { CodeReviewOrchestrator as Orchestrator };

function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}
