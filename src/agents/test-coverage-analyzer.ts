import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { TEST_COVERAGE_ANALYZER_PROMPT } from '../prompts/index.js';
import { MCP_TOOLS } from '../config/mcp.config.js';

export const TEST_COVERAGE_ANALYZER_NAME = 'test-coverage-analyzer';

/**
 * Test Coverage Analyzer
 * Statically estimates test coverage of a changed file by comparing it with the
 * repository's test files, and suggests concrete missing test cases.
 *
 * Tools (least privilege, read-only):
 * - Skill: language idioms that affect testability
 * - Read, Grep, Glob: read skill content
 * - GitHub get_file_contents: fetch the source file, list directories, read test files
 */
export const testCoverageAnalyzer: AgentDefinition = {
  description:
    'Test coverage expert. Use this agent to analyze a single changed file for missing tests: it finds ' +
    'related test files, identifies untested functions, branches, and edge cases, estimates coverage, and ' +
    'suggests concrete test cases with assertions. Returns JSON matching TestCoverageResultSchema.',
  prompt: TEST_COVERAGE_ANALYZER_PROMPT,
  tools: ['Skill', 'Read', 'Grep', 'Glob', MCP_TOOLS.github.getFileContents],
  model: 'inherit'
};
