# Enterprise Multi-Agent Code Review Orchestrator

A multi-agent system built with the Claude Agent SDK that reviews GitHub pull requests automatically. An orchestrator agent fetches the PR through the GitHub MCP server, sends every changed file to three specialized subagents in parallel, checks the combined result against Zod schemas, and writes the report as JSON, Markdown, and HTML.

## Architecture

```
                         ┌──────────────────────────────┐
  CLI (src/main.ts) ───► │  Orchestrator (query + Task) │
                         └──────────────┬───────────────┘
            GitHub MCP: get_pull_request│/ get_pull_request_files
              ┌─────────────────────────┼──────────────────────────┐
              ▼                         ▼                          ▼
   code-quality-analyzer     test-coverage-analyzer      refactoring-suggester
   (Skills + GitHub + ESLint (Skills + GitHub MCP)       (Skills + GitHub MCP)
    MCP)
              └─────────────────────────┼──────────────────────────┘
                                        ▼
                 Zod validation (ReviewReportSchema.safeParse)
                                        ▼
                 reports/{owner}_{repo}_{pr}.json | .md | .html
```

| Agent | Focus | Output schema |
|-------|-------|---------------|
| `code-quality-analyzer` | Security, performance, bug risks, maintainability, style | `CodeQualityResultSchema` |
| `test-coverage-analyzer` | Existing tests, untested functions/branches/edge cases, suggested tests | `TestCoverageResultSchema` |
| `refactoring-suggester` | Design patterns, modernization, clean code (before/after examples) | `RefactoringSuggestionSchema` |

All subagents use `model: 'inherit'`, get only the tools they need (least privilege), and can call the Skills in `.claude/skills/`: `typescript-patterns`, `javascript-best-practices`, `security-analysis`, and `performance-optimization`.

### Project structure

```
src/
├── main.ts                 # CLI entry: argument parsing, env validation, report writing
├── orchestrator.ts         # Agent SDK query(), subagent coordination, Zod validation
├── agents/                 # AgentDefinitions for the 3 subagents + registry
├── prompts/                # Orchestrator and subagent system prompts
├── config/mcp.config.ts    # GitHub and ESLint MCP server configuration
├── types/                  # Zod schemas + JSON Schema export
└── utils/                  # logger, report generator, error handler, rate limiter
.claude/skills/             # Skills used by the subagents
tests/                      # Vitest unit tests (schemas, utils, orchestrator)
reports/                    # Generated review reports
integration-test/           # Evidence of the octocat/Hello-World#1 integration run
```

### Reliability

- **Retry**: `withRetry` retries with exponential backoff plus jitter and throws `RETRY_EXHAUSTED` once all attempts fail.
- **Timeout**: `withTimeout` bounds each review attempt (`AGENT_TIMEOUT`) and aborts the agent process.
- **Rate limiting**: `RateLimiter` enforces requests per minute, tokens per minute, and a maximum number of concurrent requests over a 60-second sliding window.
- **Validation**: the structured output must pass `ReviewReportSchema.safeParse`. The summary numbers are recalculated in code from the findings.
- **Graceful degradation**: if a subagent fails for a file, the orchestrator retries it once. If it fails again, that section is marked "Analysis unavailable" and the rest of the report is still produced.

## Setup

### Prerequisites

- Node.js 18+
- Anthropic API access (Vocareum workspace or your own key) **or** AWS Bedrock credentials
- [GitHub Personal Access Token](https://github.com/settings/tokens) (recommended; scopes `repo`, `read:org`)

### Installation

```bash
# From the repository root (npm workspaces)
npm install

cd project/starter
cp .env.example .env
```

### Configuration (`.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY` | Yes* | Anthropic API key (already set in Vocareum) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` | Yes* | AWS Bedrock credentials. Use these instead of the Anthropic key |
| `ANTHROPIC_MODEL` | Yes | Model id, e.g. `claude-sonnet-5-5` (on Bedrock, the Bedrock model id) |
| `PROJECT_ROOT` | Yes | Absolute path to this directory (must contain `.claude/skills/`) |
| `GITHUB_TOKEN` | Recommended | Passed to the GitHub MCP server as `GITHUB_PERSONAL_ACCESS_TOKEN` |
| `LOG_LEVEL` | No | `error`, `warn`, `info` (default), or `debug` |

\* Configure either the Anthropic key or the AWS credentials.

> **Note:** `claude-sonnet-4-5-20250929` was retired on 2026-11-30, so the default model is now `claude-sonnet-5-5`.

Never commit `.env`. It is listed in `.gitignore`.

## Usage

```bash
# Development
npm run dev -- <owner> <repo> <pr-number>

# Production build
npm run build
npm start <owner> <repo> <pr-number>

# Example
npm run dev -- udacity cd14715-simple-todo-app 1
```

Each run prints the authentication method in use, the progress of the review, and a summary. It then writes three files:

```
reports/<owner>_<repo>_<pr-number>.json
reports/<owner>_<repo>_<pr-number>.md
reports/<owner>_<repo>_<pr-number>.html
```

Invalid input, such as missing arguments or a PR number that is not a positive integer, prints the usage message. Configuration and runtime errors print a short message without a stack trace. Detailed logs are written to `logs/`.

### Generated reports

`reports/` contains the reviews of `udacity/cd14715-simple-todo-app` PRs 1, 2, and 3, each in JSON, Markdown, and HTML.

## Testing

```bash
npm test                              # all unit tests
npm test -- schemas.test.ts           # a single file
npm run build                         # type-check and compile
```

- `tests/schemas.test.ts`: Zod schemas with valid data, invalid data, and edge cases, plus the JSON Schema export.
- `tests/utils.test.ts`: retry/backoff, timeout, rate limiter, and report generator.
- `tests/orchestrator.test.ts`: orchestrator configuration, Task-based subagent spawning, aggregation, and validation, with the Agent SDK mocked.

The integration test reviews the real PR `octocat/Hello-World#1`. It needs API credentials and network access, so it is skipped by default:

```bash
RUN_INTEGRATION=1 npm test -- orchestrator.test.ts
# or end-to-end via the CLI
npm run dev -- octocat Hello-World 1
```

Evidence of a successful integration run is in `integration-test/`:
- the console output, showing authentication, MCP server connections, the three subagents spawned via Task, and Zod validation
- the generated JSON, Markdown, and HTML reports (overall score 95/100)

## Key Technologies

- **Claude Agent SDK**: multi-agent orchestration (`query`, `Task` subagents, Skills, structured output)
- **Model Context Protocol (MCP)**: the GitHub and ESLint servers
- **Zod** and **zod-to-json-schema**: schema validation and structured output
- **TypeScript**, **Vitest**, **Winston**
