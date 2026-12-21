export type AssertionType = 'exact' | 'contains' | 'not-contains' | 'regex' | 'json-path' | 'arabic-normalized';
export declare const ASSERTION_TYPES: AssertionType[];

export interface Assertion {
  type: AssertionType | string;
  /** Expected text/pattern/JSON value, depending on type. Omit for a json-path existence check. */
  value?: unknown;
  /** json-path only, e.g. "$.user.name" or "$.items[0].id". */
  path?: string;
  /** regex only. */
  flags?: string;
  /** arabic-normalized only: "contains" (default) or "exact". */
  mode?: 'contains' | 'exact';
  /** Scoring weight, default 1. */
  weight?: number;
  /** exact/contains only; default true. */
  caseSensitive?: boolean;
  /** exact/contains only; default true. */
  trim?: boolean;
  id?: string;
}

export interface SnapshotCase {
  id: string;
  prompt?: string;
  /** Baseline output, used for the diff summary. */
  expected?: string;
  assertions: Assertion[];
}

export interface Snapshot {
  version?: number;
  name?: string;
  /** Default fail threshold, 0–1. */
  threshold?: number;
  cases: SnapshotCase[];
}

export interface AssertionResult {
  type: string;
  weight: number;
  pass: boolean;
  message: string;
  id?: string;
  expected?: unknown;
  actual?: unknown;
}

export interface DiffSummary {
  expectedLines: number;
  actualLines: number;
  unchangedLines: number;
  removedLineCount: number;
  addedLineCount: number;
  removedLines: string[];
  addedLines: string[];
  expectedWords: number;
  actualWords: number;
  /** Dice coefficient over word multisets, 0–1. */
  similarity: number;
}

export interface CaseResult {
  id: string;
  prompt?: string;
  ok: boolean;
  score: number;
  passed: number;
  failed: number;
  total: number;
  assertions: AssertionResult[];
  diff?: DiffSummary;
}

export interface RegressionResult {
  ok: boolean;
  /** Weight-averaged assertion pass rate, 0–1. */
  score: number;
  threshold: number;
  summary: {
    cases: number;
    passedCases: number;
    failedCases: number;
    assertions: number;
    passedAssertions: number;
    failedAssertions: number;
    missingCandidates: string[];
    extraCandidates: string[];
  };
  cases: CaseResult[];
}

export type Candidates =
  | string
  | Array<string | { id?: string; output?: unknown; text?: unknown }>
  | Record<string, unknown>
  | { outputs: Candidates }
  | { results: Candidates };

/** Lossy Arabic normalization for comparison (diacritics, hamza/alef forms, ة/ه, ى/ي, digits). */
export declare function normalizeArabic(text: string): string;
export declare function getJsonPath(root: unknown, path: string): { found: boolean; value: unknown };
export declare function evaluateAssertion(assertion: Assertion, output: unknown): AssertionResult;
export declare function diffSummary(expected: string, actual: string): DiffSummary;
export declare function createSnapshot(
  baseline: Array<{ id?: string; prompt?: string; output?: unknown; expected?: unknown }>,
  options?: { assertionType?: 'exact' | 'contains' | 'arabic-normalized'; name?: string; threshold?: number },
): Snapshot;
export declare function validateSnapshot(snapshot: Snapshot | SnapshotCase[]): { ok: boolean; errors: string[] };
export declare function compareOutputs(snapshot: Snapshot | SnapshotCase[], candidates: Candidates, options?: { threshold?: number }): RegressionResult;
export declare const runRegression: typeof compareOutputs;
export declare function formatReport(result: RegressionResult): string;
export declare function formatMarkdown(result: RegressionResult): string;
