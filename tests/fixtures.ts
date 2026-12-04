import type {
  CodeQualityResult,
  TestCoverageResult,
  RefactoringSuggestion,
  ReviewReport
} from '../src/types/index.js';

/**
 * Shared valid test data matching the Zod schemas in src/types/
 */

export const validCodeQuality: CodeQualityResult = {
  file: 'src/premium.ts',
  issues: [
    {
      line: 42,
      severity: 'critical',
      category: 'security',
      description: 'Subscription price is read from the request body, so clients can set any price.',
      suggestion: 'Look up the price server-side: const price = PLAN_PRICES[planId];'
    },
    {
      line: 88,
      severity: 'medium',
      category: 'maintainability',
      description: 'Magic number 30 used for the trial length.',
      suggestion: 'Extract a TRIAL_DAYS constant.'
    }
  ],
  overallScore: 70,
  summary: 'Functional code with one critical security issue.'
};

export const validTestCoverage: TestCoverageResult = {
  file: 'src/premium.ts',
  hasTests: false,
  testFiles: [],
  untestedPaths: [
    {
      type: 'function',
      location: 'upgradeToPremium() line 40',
      priority: 'critical',
      reasoning: 'Handles payments and is not tested.',
      suggestedTest: "it('rejects unknown plans', () => { expect(() => upgradeToPremium(user, 'x')).toThrow(); });"
    },
    {
      type: 'edge-case',
      location: 'isPremium() expired subscription',
      priority: 'medium',
      reasoning: 'Expiry boundary is not covered.',
      suggestedTest: "it('returns false after expiry', () => { expect(isPremium(expiredUser)).toBe(false); });"
    }
  ],
  coverageEstimate: 0,
  summary: 'New file without tests.'
};

export const validRefactoring: RefactoringSuggestion = {
  file: 'src/premium.ts',
  suggestions: [
    {
      type: 'pattern-improvement',
      location: 'getPlanPrice() lines 10-30',
      impact: 'medium',
      description: 'Replace if/else chain with a lookup table.',
      before: "if (plan === 'basic') return 5; else if (plan === 'pro') return 10;",
      after: "const PLAN_PRICES = { basic: 5, pro: 10 } as const;\nreturn PLAN_PRICES[plan];",
      benefits: 'Simpler and easier to extend with new plans.'
    }
  ],
  summary: 'One structural improvement suggested.'
};

export const validReport: ReviewReport = {
  pullRequest: { owner: 'udacity', repo: 'cd14715-simple-todo-app', number: 3 },
  fileReviews: [
    {
      file: 'src/premium.ts',
      codeQuality: validCodeQuality,
      testCoverage: validTestCoverage,
      refactorings: validRefactoring
    }
  ],
  summary: {
    totalFiles: 1,
    overallScore: 42,
    criticalIssues: 1,
    highPriorityTests: 1,
    refactoringOpportunities: 1
  },
  recommendations: [
    {
      priority: 'critical',
      category: 'Security',
      description: 'Compute subscription prices on the server.',
      files: ['src/premium.ts']
    }
  ],
  metadata: {
    analyzedAt: '2026-12-04T12:00:00.000Z',
    duration: 1234,
    agentVersions: { 'code-quality-analyzer': '1.0.0' }
  }
};
