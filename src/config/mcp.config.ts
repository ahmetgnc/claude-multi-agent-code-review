/**
 * Model Context Protocol (MCP) server configurations
 *
 * Required MCP Servers:
 * 1. GitHub - For PR/repo operations
 * 2. ESLint - For code linting and style analysis
 *
 * Documentation:
 * - MCP Protocol: https://modelcontextprotocol.io
 * - GitHub MCP: https://github.com/github/github-mcp-server
 * - ESLint MCP: https://eslint.org/docs/latest/use/mcp
 *
 * Secrets are never hardcoded: the GitHub token is read from process.env at runtime.
 */

export const mcpServersConfig = {
  /**
   * GitHub MCP Server
   * Provides tools for GitHub API operations (pull requests, files, repository contents).
   *
   * The server expects GITHUB_PERSONAL_ACCESS_TOKEN, so we map our GITHUB_TOKEN from .env
   * to that name. The token is optional for public repositories but recommended for
   * higher rate limits and private repository access.
   */
  github: {
    type: 'stdio' as const,
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    env: {
      GITHUB_PERSONAL_ACCESS_TOKEN: process.env.GITHUB_TOKEN || ''
    }
  },

  /**
   * ESLint MCP Server
   * Provides tools for linting and code quality analysis. No authentication required.
   */
  eslint: {
    type: 'stdio' as const,
    command: 'npx',
    args: ['-y', '@eslint/mcp@latest'],
    env: {}
  }
};

/**
 * MCP tool names exposed to the agents.
 * The Claude Agent SDK names MCP tools as `mcp__<server>__<tool>`.
 */
export const MCP_TOOLS = {
  github: {
    getPullRequest: 'mcp__github__get_pull_request',
    getPullRequestFiles: 'mcp__github__get_pull_request_files',
    getFileContents: 'mcp__github__get_file_contents'
  },
  eslint: {
    lintFiles: 'mcp__eslint__lint-files'
  }
} as const;

/**
 * All MCP tools the orchestrator is allowed to use, derived from the connected MCP servers.
 */
export const mcpAllowedTools: string[] = [
  ...Object.values(MCP_TOOLS.github),
  ...Object.values(MCP_TOOLS.eslint)
];
