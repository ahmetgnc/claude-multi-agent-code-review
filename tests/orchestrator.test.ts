import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReviewReport } from '../src/types/index.js';
import { validReport } from './fixtures.js';

/**
 * Tests for CodeReviewOrchestrator
 *
 * The Claude Agent SDK `query` function is mocked so these tests run offline,
 * without API keys, MCP servers, or rate-limit delays.
 */

type MockMessage = Record<string, unknown>;
let mockMessages: MockMessage[] = [];

const queryMock = vi.fn((_params: { prompt: string; options: Record<string, unknown> }) => {
  return (async function* () {
    for (const message of mockMessages) yield message;
  })();
});

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (params: { prompt: string; options: Record<string, unknown> }) => queryMock(params)
}));

const { CodeReviewOrchestrator, Orchestrator, calculateSummary, ORCHESTRATOR_ALLOWED_TOOLS } =
  await import('../src/orchestrator.js');
const { ErrorCodes } = await import('../src/utils/index.js');

/** Build the SDK message stream for a successful multi-agent run */
function successfulRun(structuredOutput: unknown): MockMessage[] {
  const taskCall = (agent: string, id: string) => ({
    type: 'tool_use',
    id,
    name: 'Task',
    input: { subagent_type: agent, description: `${agent} on src/premium.ts`, prompt: '...' }
  });

  return [
    {
      type: 'system',
      subtype: 'init',
      mcp_servers: [
        { name: 'github', status: 'connected' },
        { name: 'eslint', status: 'connected' }
      ],
      skills: [],
      agents: []
    },
    {
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'tool_use', id: 't0', name: 'mcp__github__get_pull_request_files', input: {} }
        ]
      }
    },
    {
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [
          taskCall('code-quality-analyzer', 't1'),
          taskCall('test-coverage-analyzer', 't2'),
          taskCall('refactoring-suggester', 't3')
        ]
      }
    },
    {
      type: 'assistant',
      parent_tool_use_id: 't1',
      message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'security-analysis' } }] }
    },
    {
      type: 'result',
      subtype: 'success',
      num_turns: 5,
      total_cost_usd: 0.1,
      usage: { input_tokens: 1000, output_tokens: 500 },
      permission_denials: [],
      structured_output: structuredOutput
    }
  ];
}

const fastOptions = { model: 'test-model', maxRetries: 1, retryDelayMs: 1, projectRoot: '/tmp/project' };

beforeEach(() => {
  queryMock.mockClear();
  mockMessages = [];
});

describe('CodeReviewOrchestrator', () => {
  describe('Configuration', () => {
    it('should initialize with default options', () => {
      process.env.ANTHROPIC_MODEL = 'env-model';
      const orchestrator = new CodeReviewOrchestrator();
      const config = orchestrator.getConfig();
      expect(config.model).toBe('env-model');
      expect(config.maxTurns).toBeGreaterThan(10);
      expect(config.maxRetries).toBeGreaterThanOrEqual(1);
      expect(config.timeoutMs).toBeGreaterThan(0);
    });

    it('should throw a configuration error when no model is configured', () => {
      const previous = process.env.ANTHROPIC_MODEL;
      delete process.env.ANTHROPIC_MODEL;
      expect(() => new CodeReviewOrchestrator()).toThrow(/ANTHROPIC_MODEL/);
      process.env.ANTHROPIC_MODEL = previous;
    });

    it('should accept custom rate limit configuration', async () => {
      const orchestrator = new CodeReviewOrchestrator({
        ...fastOptions,
        rateLimits: { maxRequestsPerMinute: 7, maxTokensPerMinute: 1234, maxConcurrent: 1 }
      });
      const status = orchestrator.getRateLimiterStatus();
      expect(status.availableRequests).toBe(7);
      expect(status.availableTokens).toBe(1234);
    });

    it('should export the Orchestrator alias', () => {
      expect(Orchestrator).toBe(CodeReviewOrchestrator);
    });
  });

  describe('reviewPullRequest', () => {
    it('should configure query with MCP servers, Task tool, agents, and structured output', async () => {
      mockMessages = successfulRun(validReport);
      await new CodeReviewOrchestrator(fastOptions).reviewPullRequest('udacity', 'cd14715-simple-todo-app', 3);

      expect(queryMock).toHaveBeenCalledTimes(1);
      const { prompt, options } = queryMock.mock.calls[0]![0];
      expect(prompt).toContain('udacity/cd14715-simple-todo-app#3');
      expect(prompt).toContain('mcp__github__get_pull_request_files');
      expect(options.model).toBe('test-model');
      expect(Object.keys(options.mcpServers as object)).toEqual(['github', 'eslint']);
      expect(options.allowedTools).toEqual(expect.arrayContaining([
        'Task',
        'Skill',
        'mcp__github__get_pull_request',
        'mcp__github__get_pull_request_files',
        'mcp__eslint__lint-files'
      ]));
      expect(Object.keys(options.agents as object)).toEqual([
        'code-quality-analyzer',
        'test-coverage-analyzer',
        'refactoring-suggester'
      ]);
      expect(options.outputFormat).toMatchObject({ type: 'json_schema' });
      expect(options.settingSources).toEqual(['project']);
    });

    it('should spawn all 3 subagents (registered with model inherit and the Skill tool)', async () => {
      mockMessages = successfulRun(validReport);
      await new CodeReviewOrchestrator(fastOptions).reviewPullRequest('udacity', 'cd14715-simple-todo-app', 3);

      const agents = queryMock.mock.calls[0]![0].options.agents as Record<string, { model: string; tools: string[]; description: string }>;
      for (const agent of Object.values(agents)) {
        expect(agent.model).toBe('inherit');
        expect(agent.tools).toContain('Skill');
        expect(agent.description.length).toBeGreaterThan(20);
      }
      expect(ORCHESTRATOR_ALLOWED_TOOLS).toContain('Task');
    });

    it('should aggregate results into ReviewReport with trusted metadata and recalculated summary', async () => {
      const modelOutput: ReviewReport = {
        ...validReport,
        pullRequest: { owner: 'wrong', repo: 'wrong', number: 999 },
        summary: { totalFiles: 9, overallScore: 1, criticalIssues: 0, highPriorityTests: 0, refactoringOpportunities: 0 }
      };
      mockMessages = successfulRun(modelOutput);

      const report = await new CodeReviewOrchestrator(fastOptions)
        .reviewPullRequest('udacity', 'cd14715-simple-todo-app', 3);

      expect(report.pullRequest).toEqual({ owner: 'udacity', repo: 'cd14715-simple-todo-app', number: 3 });
      expect(report.summary).toEqual(calculateSummary(validReport.fileReviews));
      expect(Object.keys(report.metadata.agentVersions)).toHaveLength(3);
      expect(report.metadata.duration).toBeGreaterThanOrEqual(0);
      expect(report.fileReviews[0]!.codeQuality.issues).toHaveLength(2);
    });

    it('should validate output with Zod schema and fail clearly on invalid output', async () => {
      mockMessages = successfulRun({ pullRequest: { owner: 'x' } });
      const error = await new CodeReviewOrchestrator(fastOptions)
        .reviewPullRequest('udacity', 'cd14715-simple-todo-app', 3)
        .catch(e => e);

      expect(error.code).toBe(ErrorCodes.RETRY_EXHAUSTED);
      expect(error.message).toContain('VALIDATION_FAILED');
    });

    it('should retry failed attempts and report agent failures', async () => {
      mockMessages = [{ type: 'result', subtype: 'error_max_turns', num_turns: 40, permission_denials: [] }];
      const error = await new CodeReviewOrchestrator({ ...fastOptions, maxRetries: 2 })
        .reviewPullRequest('udacity', 'cd14715-simple-todo-app', 3)
        .catch(e => e);

      expect(queryMock).toHaveBeenCalledTimes(2);
      expect(error.code).toBe(ErrorCodes.RETRY_EXHAUSTED);
      expect(error.message).toContain('AGENT_FAILED');
    });

    it('should release the rate limiter slot after a review', async () => {
      mockMessages = successfulRun(validReport);
      const orchestrator = new CodeReviewOrchestrator(fastOptions);
      await orchestrator.reviewPullRequest('udacity', 'cd14715-simple-todo-app', 3);
      expect(orchestrator.getRateLimiterStatus().activeRequests).toBe(0);
      expect(orchestrator.getRateLimiterStatus().tokensInWindow).toBe(1500);
    });
  });

  describe('calculateSummary', () => {
    it('computes scores and counts from aggregated findings', () => {
      expect(calculateSummary(validReport.fileReviews)).toEqual({
        totalFiles: 1,
        overallScore: Math.round(0.6 * 70 + 0.4 * 0),
        criticalIssues: 1,
        highPriorityTests: 1,
        refactoringOpportunities: 1
      });
    });

    it('handles an empty list of files', () => {
      expect(calculateSummary([])).toEqual({
        totalFiles: 0,
        overallScore: 0,
        criticalIssues: 0,
        highPriorityTests: 0,
        refactoringOpportunities: 0
      });
    });
  });

  describe('Integration', () => {
    /**
     * Integration test case (Task 5.2): fetches and reviews a real PR.
     * Requires ANTHROPIC_API_KEY, ANTHROPIC_MODEL, network access and npx.
     * Skipped by default; run manually with:
     *   RUN_INTEGRATION=1 npm test -- orchestrator.test.ts
     * or end-to-end via the CLI:
     *   npm run dev -- octocat Hello-World 1
     */
    it.skipIf(!process.env.RUN_INTEGRATION)('should review a real small PR (octocat/Hello-World#1)', async () => {
      vi.doUnmock('@anthropic-ai/claude-agent-sdk');
      vi.resetModules();
      await import('dotenv/config');
      const { CodeReviewOrchestrator: RealOrchestrator } = await import('../src/orchestrator.js');
      const { ReviewReportSchema } = await import('../src/types/index.js');

      const report = await new RealOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1);

      expect(ReviewReportSchema.safeParse(report).success).toBe(true);
      expect(report.fileReviews.length).toBeGreaterThan(0);
      expect(report.summary.overallScore).toBeGreaterThanOrEqual(0);
      expect(report.summary.overallScore).toBeLessThanOrEqual(100);
    }, 15 * 60 * 1000);
  });
});
