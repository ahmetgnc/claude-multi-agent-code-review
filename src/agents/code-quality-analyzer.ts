import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { CODE_QUALITY_ANALYZER_PROMPT } from '../prompts/index.js';
import { MCP_TOOLS } from '../config/mcp.config.js';

export const CODE_QUALITY_ANALYZER_NAME = 'code-quality-analyzer';

/**
 * Code Quality Analyzer
 * Analyzes a changed file for security vulnerabilities, performance issues,
 * bug risks, and maintainability concerns. Uses Claude Skills for language
 * and security expertise, and the ESLint MCP server for linting.
 *
 * Tools (least privilege):
 * - Skill: load typescript-patterns / javascript-best-practices / security-analysis / performance-optimization
 * - Read, Grep, Glob: read skill content and local temp copies
 * - Write: only to stage a temp copy under .temp/ so ESLint can lint it
 * - GitHub get_file_contents: fetch the full file at the PR head commit
 * - ESLint lint-files: static linting
 */
export const codeQualityAnalyzer: AgentDefinition = {
  description:
    'Code quality expert. Use this agent to analyze a single changed file for security vulnerabilities, ' +
    'performance problems, bug risks, and best-practice violations. Returns JSON matching ' +
    'CodeQualityResultSchema with line-level issues, severities, and a 0-100 quality score.',
  prompt: CODE_QUALITY_ANALYZER_PROMPT,
  tools: [
    'Skill',
    'Read',
    'Grep',
    'Glob',
    'Write',
    MCP_TOOLS.github.getFileContents,
    MCP_TOOLS.eslint.lintFiles
  ],
  model: 'inherit'
};
