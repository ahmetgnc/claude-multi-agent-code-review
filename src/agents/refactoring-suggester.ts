import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { REFACTORING_SUGGESTER_PROMPT } from '../prompts/index.js';
import { MCP_TOOLS } from '../config/mcp.config.js';

export const REFACTORING_SUGGESTER_NAME = 'refactoring-suggester';

/**
 * Refactoring Suggester
 * Identifies behavior-preserving structural improvements: design patterns,
 * modern language features, extract method/class candidates, dead code.
 *
 * Tools (least privilege, read-only):
 * - Skill: language idioms for modernization suggestions
 * - Read, Grep, Glob: read skill content
 * - GitHub get_file_contents: fetch the full file at the PR head commit
 */
export const refactoringSuggester: AgentDefinition = {
  description:
    'Refactoring expert. Use this agent to analyze a single changed file for refactoring opportunities: ' +
    'design patterns, modernization, extract-function candidates, simplification, and dead code. ' +
    'Returns JSON matching RefactoringSuggestionSchema with before/after code examples.',
  prompt: REFACTORING_SUGGESTER_PROMPT,
  tools: ['Skill', 'Read', 'Grep', 'Glob', MCP_TOOLS.github.getFileContents],
  model: 'inherit'
};
