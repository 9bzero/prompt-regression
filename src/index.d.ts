export type AssertionType = 'exact' | 'contains' | 'not-contains' | 'contains-all' | 'contains-any' | 'starts-with' | 'ends-with' | 'regex' | 'not-regex' | 'json-path' | 'number-close' | 'arabic-normalized';
export declare const ASSERTION_TYPES: AssertionType[];

export interface Assertion {
  type: AssertionType | string;
  /** Expected text/pattern/JSON value, depending on type. Omit for a json-path existence check. */
  value?: unknown;
  /** json-path only, e.g. "$.user.name" or "$.items[0].id". */
  path?: string;
  /** regex / not-regex only. */
  flags?: string;
  /** number-close only: allowed absolute difference from the first number in the output. Default 0. */
  tolerance?: number;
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
  /** contains-all / contains-any: the values that were not found. */
  missing?: string[];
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

export type AssertionStability = 'stable-pass' | 'stable-fail' | 'flaky';

export interface RepeatedAssertionResult {
  index: number;
  id?: string;
  type: string;
  weight: number;
  runs: number;
  passes: number;
  failures: number;
  /** Fraction of runs passed, 0–1. */
  passRate: number;
  status: AssertionStability;
}

export interface RepeatedCaseResult {
  id: string;
  prompt?: string;
  runs: number;
  /** Runs in which every assertion of the case passed. */
  passedRuns: number;
  passRate: number;
  meanScore: number;
  minScore: number;
  maxScore: number;
  /** True when at least one assertion passed some runs and failed others. */
  flaky: boolean;
  flakyAssertions: number;
  assertions: RepeatedAssertionResult[];
}

export interface RepeatedResult {
  ok: boolean;
  /** Same as meanScore. */
  score: number;
  meanScore: number;
  minScore: number;
  maxScore: number;
  /** Population standard deviation of the per-run scores. */
  scoreStdDev: number;
  threshold: number;
  maxFlakyAssertions: number | null;
  summary: {
    runs: number;
    cases: number;
    assertions: number;
    stablePassAssertions: number;
    stableFailAssertions: number;
    flakyAssertions: number;
    flakyCases: number;
    missingCandidates: string[];
    extraCandidates: string[];
  };
  runs: Array<{
    run: number;
    ok: boolean;
    score: number;
    passedCases: number;
    failedCases: number;
    passedAssertions: number;
    failedAssertions: number;
  }>;
  cases: RepeatedCaseResult[];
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
/**
 * Score several candidate runs of the same snapshot and classify each
 * assertion as stable-pass, stable-fail, or flaky. `ok` requires the mean
 * score to reach the threshold and, when set, the flaky count to stay
 * within maxFlakyAssertions.
 */
export declare function compareRepeated(
  snapshot: Snapshot | SnapshotCase[],
  runs: Candidates[],
  options?: { threshold?: number; maxFlakyAssertions?: number },
): RepeatedResult;
export declare function formatReport(result: RegressionResult): string;
export declare function formatMarkdown(result: RegressionResult): string;
export declare function formatRepeatReport(result: RepeatedResult): string;
export declare function formatRepeatMarkdown(result: RepeatedResult): string;
