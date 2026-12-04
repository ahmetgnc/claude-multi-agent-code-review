import { describe, it, expect } from 'vitest';
import { ZodError } from 'zod';
import {
  CodeQualityResultSchema,
  TestCoverageResultSchema,
  RefactoringSuggestionSchema,
  ReviewReportSchema,
  CodeQualityResultJSONSchema,
  TestCoverageResultJSONSchema,
  RefactoringSuggestionJSONSchema,
  ReviewReportJSONSchema
} from '../src/types/index.js';
import {
  validCodeQuality,
  validTestCoverage,
  validRefactoring,
  validReport
} from './fixtures.js';

const clone = <T>(value: T): T => structuredClone(value);

describe('Zod schemas', () => {
  describe('Valid data', () => {
    it('CodeQualityResultSchema accepts valid data', () => {
      expect(() => CodeQualityResultSchema.parse(validCodeQuality)).not.toThrow();
    });

    it('TestCoverageResultSchema accepts valid data', () => {
      expect(() => TestCoverageResultSchema.parse(validTestCoverage)).not.toThrow();
    });

    it('RefactoringSuggestionSchema accepts valid data', () => {
      expect(() => RefactoringSuggestionSchema.parse(validRefactoring)).not.toThrow();
    });

    it('ReviewReportSchema accepts a complete report', () => {
      const parsed = ReviewReportSchema.parse(validReport);
      expect(parsed.fileReviews).toHaveLength(1);
      expect(parsed.pullRequest.number).toBe(3);
    });
  });

  describe('Invalid data', () => {
    it('rejects an invalid severity enum value', () => {
      const data = clone(validCodeQuality) as unknown as { issues: Array<{ severity: string }> };
      data.issues[0]!.severity = 'blocker';
      expect(() => CodeQualityResultSchema.parse(data)).toThrow(ZodError);
    });

    it('rejects an invalid category enum value', () => {
      const data = clone(validCodeQuality) as unknown as { issues: Array<{ category: string }> };
      data.issues[0]!.category = 'naming';
      expect(() => CodeQualityResultSchema.parse(data)).toThrow(ZodError);
    });

    it('rejects wrong types (line as string)', () => {
      const data = clone(validCodeQuality) as unknown as { issues: Array<{ line: unknown }> };
      data.issues[0]!.line = '42';
      expect(() => CodeQualityResultSchema.parse(data)).toThrow(ZodError);
    });

    it('rejects missing required fields', () => {
      const { summary: _summary, ...withoutSummary } = validTestCoverage;
      expect(() => TestCoverageResultSchema.parse(withoutSummary)).toThrow(ZodError);
    });

    it('rejects an invalid untested path type and priority', () => {
      const data = clone(validTestCoverage) as unknown as {
        untestedPaths: Array<{ type: string; priority: string }>;
      };
      data.untestedPaths[0]!.type = 'module';
      expect(() => TestCoverageResultSchema.parse(data)).toThrow(ZodError);

      const data2 = clone(validTestCoverage) as unknown as { untestedPaths: Array<{ priority: string }> };
      data2.untestedPaths[0]!.priority = 'urgent';
      expect(() => TestCoverageResultSchema.parse(data2)).toThrow(ZodError);
    });

    it('rejects an invalid refactoring type and impact', () => {
      const data = clone(validRefactoring) as unknown as { suggestions: Array<{ type: string; impact: string }> };
      data.suggestions[0]!.type = 'rewrite';
      expect(() => RefactoringSuggestionSchema.parse(data)).toThrow(ZodError);

      const data2 = clone(validRefactoring) as unknown as { suggestions: Array<{ impact: string }> };
      data2.suggestions[0]!.impact = 'critical';
      expect(() => RefactoringSuggestionSchema.parse(data2)).toThrow(ZodError);
    });

    it('rejects scores outside 0-100', () => {
      expect(() => CodeQualityResultSchema.parse({ ...validCodeQuality, overallScore: 101 })).toThrow(ZodError);
      expect(() => CodeQualityResultSchema.parse({ ...validCodeQuality, overallScore: -1 })).toThrow(ZodError);
      expect(() => TestCoverageResultSchema.parse({ ...validTestCoverage, coverageEstimate: 150 })).toThrow(ZodError);
    });

    it('rejects a report with an invalid recommendation priority', () => {
      const data = clone(validReport) as unknown as { recommendations: Array<{ priority: string }> };
      data.recommendations[0]!.priority = 'urgent';
      expect(() => ReviewReportSchema.parse(data)).toThrow(ZodError);
    });

    it('rejects a report with a missing pullRequest', () => {
      const { pullRequest: _pr, ...withoutPr } = validReport;
      expect(ReviewReportSchema.safeParse(withoutPr).success).toBe(false);
    });

    it('rejects non-object input', () => {
      expect(ReviewReportSchema.safeParse(null).success).toBe(false);
      expect(ReviewReportSchema.safeParse('report').success).toBe(false);
    });
  });

  describe('Edge cases', () => {
    it('accepts empty arrays', () => {
      expect(() => CodeQualityResultSchema.parse({ ...validCodeQuality, issues: [] })).not.toThrow();
      expect(() =>
        TestCoverageResultSchema.parse({ ...validTestCoverage, untestedPaths: [], testFiles: [] })
      ).not.toThrow();
      expect(() => RefactoringSuggestionSchema.parse({ ...validRefactoring, suggestions: [] })).not.toThrow();
      expect(() =>
        ReviewReportSchema.parse({ ...validReport, fileReviews: [], recommendations: [] })
      ).not.toThrow();
    });

    it('accepts boundary scores 0 and 100', () => {
      for (const score of [0, 100]) {
        expect(() => CodeQualityResultSchema.parse({ ...validCodeQuality, overallScore: score })).not.toThrow();
        expect(() => TestCoverageResultSchema.parse({ ...validTestCoverage, coverageEstimate: score })).not.toThrow();
      }
    });

    it('strips unknown fields and keeps required ones', () => {
      const parsed = CodeQualityResultSchema.parse({ ...validCodeQuality, extra: 'ignored' });
      expect(parsed).not.toHaveProperty('extra');
      expect(parsed.file).toBe(validCodeQuality.file);
    });

    it('accepts an empty agentVersions record and rejects non-string versions', () => {
      expect(() =>
        ReviewReportSchema.parse({ ...validReport, metadata: { ...validReport.metadata, agentVersions: {} } })
      ).not.toThrow();
      expect(
        ReviewReportSchema.safeParse({
          ...validReport,
          metadata: { ...validReport.metadata, agentVersions: { agent: 1 } }
        }).success
      ).toBe(false);
    });
  });

  describe('JSON Schema export (zodToJsonSchema)', () => {
    it('produces object schemas for all result types', () => {
      for (const schema of [
        CodeQualityResultJSONSchema,
        TestCoverageResultJSONSchema,
        RefactoringSuggestionJSONSchema,
        ReviewReportJSONSchema
      ]) {
        expect(schema.type).toBe('object');
        expect(schema.properties).toBeTypeOf('object');
      }
    });

    it('marks required properties correctly on the ReviewReport schema', () => {
      expect(ReviewReportJSONSchema.required).toEqual(
        expect.arrayContaining(['pullRequest', 'fileReviews', 'summary', 'recommendations', 'metadata'])
      );
    });

    it('marks required properties correctly on subagent schemas', () => {
      expect(CodeQualityResultJSONSchema.required).toEqual(
        expect.arrayContaining(['file', 'issues', 'overallScore', 'summary'])
      );
      expect(TestCoverageResultJSONSchema.required).toEqual(
        expect.arrayContaining(['file', 'hasTests', 'testFiles', 'untestedPaths', 'coverageEstimate', 'summary'])
      );
      expect(RefactoringSuggestionJSONSchema.required).toEqual(
        expect.arrayContaining(['file', 'suggestions', 'summary'])
      );
    });

    it('preserves enum values and numeric bounds', () => {
      const props = CodeQualityResultJSONSchema.properties as Record<string, Record<string, unknown>>;
      const issueItem = (props.issues!.items as { properties: Record<string, Record<string, unknown>> });
      expect(issueItem.properties.severity!.enum).toEqual(['critical', 'high', 'medium', 'low', 'info']);
      expect(props.overallScore).toMatchObject({ minimum: 0, maximum: 100 });
    });

    it('inlines definitions (no unresolved $ref) for SDK compatibility', () => {
      const json = JSON.stringify(ReviewReportJSONSchema);
      const refs = json.match(/"\$ref":"([^"]+)"/g) ?? [];
      // $refStrategy 'root' only produces refs that resolve from the document root
      for (const ref of refs) {
        expect(ref).toMatch(/"\$ref":"#/);
      }
      expect(() => JSON.parse(json)).not.toThrow();
    });
  });
});
