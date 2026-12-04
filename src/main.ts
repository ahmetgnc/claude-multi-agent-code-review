// Load environment variables first: ES module imports are evaluated in order, and the
// logger / MCP config read process.env when they are loaded.
import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CodeReviewOrchestrator } from './orchestrator.js';
import { ReportGenerator, ErrorCodes, isReviewError } from './utils/index.js';

const USAGE = 'Usage: npm run dev -- <owner> <repo> <pr-number>\nExample: npm run dev -- udacity cd14715-simple-todo-app 1';

interface CliArgs {
  owner: string;
  repo: string;
  prNumber: number;
}

/**
 * Print a user-friendly error and exit (no stack traces).
 */
function fail(message: string): never {
  console.error(`❌ ${message}`);
  process.exit(1);
}

/**
 * 1. Validate command-line arguments.
 * process.argv = ['node', 'main.ts', owner, repo, prNumber]
 */
function parseArgs(argv: string[]): CliArgs {
  const [owner, repo, prNumberStr] = argv.slice(2);

  if (!owner || !repo || !prNumberStr) {
    fail(`Missing required arguments.\n${USAGE}`);
  }

  const prNumber = parseInt(prNumberStr, 10);
  if (!/^\d+$/.test(prNumberStr.trim()) || isNaN(prNumber) || prNumber <= 0) {
    fail(`PR number must be a positive integer (received "${prNumberStr}").\n${USAGE}`);
  }

  return { owner, repo, prNumber };
}

/**
 * 2. Validate authentication: Anthropic API key OR AWS Bedrock credentials.
 */
function validateAuthentication(): void {
  const hasAnthropicAPI = !!process.env.ANTHROPIC_API_KEY;
  const hasAWSKeys = !!(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);

  if (!hasAnthropicAPI && hasAWSKeys && !process.env.AWS_REGION) {
    fail('AWS credentials found but AWS_REGION is not set. Add AWS_REGION (e.g. us-east-1) to your .env file.');
  }

  const hasAWSCredentials = hasAWSKeys && !!process.env.AWS_REGION;

  if (!hasAnthropicAPI && !hasAWSCredentials) {
    console.error('❌ Authentication required. Set one of:');
    console.error('   - ANTHROPIC_API_KEY, or');
    console.error('   - AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY + AWS_REGION');
    console.error('Add them to your .env file (see .env.example).');
    process.exit(1);
  }

  console.log(hasAnthropicAPI ? '🔐 Using Anthropic API authentication' : '🔐 Using AWS Bedrock authentication');
}

/**
 * 3. Validate ANTHROPIC_MODEL (required for both authentication methods).
 */
function validateModel(): void {
  if (!process.env.ANTHROPIC_MODEL) {
    console.error('❌ ANTHROPIC_MODEL environment variable is required. Add it to your .env file:');
    console.error('   - Anthropic API: ANTHROPIC_MODEL=claude-sonnet-5-5');
    console.error('   - AWS Bedrock:   ANTHROPIC_MODEL=us.anthropic.claude-sonnet-4-5-20250929-v1:0');
    process.exit(1);
  }
  console.log(`🤖 Model: ${process.env.ANTHROPIC_MODEL}`);

  if (!process.env.GITHUB_TOKEN) {
    console.warn('⚠️  GITHUB_TOKEN is not set. Public repositories still work, but GitHub rate limits are lower.');
  }
}

/**
 * Convert an error into an actionable, user-friendly message.
 */
function toFriendlyMessage(error: unknown): string {
  if (isReviewError(error)) {
    switch (error.code) {
      case ErrorCodes.AGENT_TIMEOUT:
        return 'The review timed out. Try again, or review a smaller pull request.';
      case ErrorCodes.RETRY_EXHAUSTED:
        return `The review failed after several attempts. ${error.message}\nCheck your API credentials, network connection, and that the PR exists.`;
      case ErrorCodes.VALIDATION_FAILED:
      case ErrorCodes.STRUCTURED_OUTPUT_FAILED:
        return 'The agents returned a report that does not match the expected schema. Please run the review again.';
      case ErrorCodes.INVALID_CONFIG:
        return `Configuration error: ${error.message}`;
      default:
        return `${error.message} [${error.code}]`;
    }
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

async function main(): Promise<void> {
  const { owner, repo, prNumber } = parseArgs(process.argv);
  validateAuthentication();
  validateModel();

  console.log(`\n🔍 Reviewing ${owner}/${repo}#${prNumber} ...`);
  console.log('   This can take several minutes while the subagents analyze each file.\n');

  try {
    // 4. Run the review
    const orchestrator = new CodeReviewOrchestrator();
    const report = await orchestrator.reviewPullRequest(owner, repo, prNumber);

    // 5. Generate reports in all three formats
    const generator = new ReportGenerator();
    const reportsDir = path.resolve(process.env.PROJECT_ROOT ?? process.cwd(), 'reports');
    await mkdir(reportsDir, { recursive: true });

    const baseName = `${owner}_${repo}_${prNumber}`;
    const outputs: Array<[string, string]> = [
      [`${baseName}.json`, generator.generateJSONReport(report)],
      [`${baseName}.md`, generator.generateMarkdownReport(report)],
      [`${baseName}.html`, generator.generateHTMLReport(report)]
    ];

    for (const [fileName, content] of outputs) {
      await writeFile(path.join(reportsDir, fileName), content, 'utf-8');
    }

    console.log('\n✅ Review complete!');
    console.log(`   Overall score:              ${report.summary.overallScore}/100`);
    console.log(`   Files reviewed:             ${report.summary.totalFiles}`);
    console.log(`   Critical issues:            ${report.summary.criticalIssues}`);
    console.log(`   High priority tests:        ${report.summary.highPriorityTests}`);
    console.log(`   Refactoring opportunities:  ${report.summary.refactoringOpportunities}`);
    console.log('\n📄 Reports saved:');
    for (const [fileName] of outputs) {
      console.log(`   - ${path.join(reportsDir, fileName)}`);
    }
  } catch (error) {
    fail(`Review failed: ${toFriendlyMessage(error)}\n   See logs/error.log for details.`);
  }
}

main().catch(error => fail(toFriendlyMessage(error)));
