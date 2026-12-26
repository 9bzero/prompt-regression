# Changelog

## Unreleased

## 0.2.0

### Added

- New assertions: `contains-all`, `contains-any`, `starts-with`,
  `ends-with`, `not-regex`, and `number-close` (first number in the
  output within a tolerance; Western and Arabic-Indic digits,
  thousands separators, and Arabic decimal marks understood).
- Published benchmark: 106 labeled assertion cases in `benchmark/`
  (near-misses included), reproducible with `node benchmark/run.mjs`.

### Fixed

- Playground no longer depends on a CDN copy of `@main` (which can lag
  behind new exports and break the module import): it loads the synced
  local copy in `docs/prompt-regression.js` first, with the CDN only as a
  fallback. A test keeps the copy identical to `src/index.js`.

### Added

- Repeated-run scoring for non-deterministic models: `compareRepeated`
  (plus `formatRepeatReport`/`formatRepeatMarkdown`) scores several
  candidate runs of one snapshot, classifies every assertion as
  stable-pass, stable-fail, or flaky with its pass rate, and reports
  mean/min/max score and score standard deviation. The gate is the mean
  score against the threshold, with an optional `maxFlakyAssertions`
  limit so a suite that passes on average can still fail for being
  unstable. CLI: `--repeat <file>` (repeatable) and `--max-flaky <n>`,
  working with text, `--json`, and `--markdown` output; the playground
  accepts additional runs too. New example: `examples/candidate-run2.json`.

## 0.1.0

- Initial release: `compareOutputs`/`runRegression`, `createSnapshot`, `evaluateAssertion`, `validateSnapshot`, `normalizeArabic`, `diffSummary`, `getJsonPath`, and a CI-friendly CLI.
- Snapshot a prompt with expected-output assertions — `exact`, `contains`, `not-contains`, `regex`, `json-path`, and `arabic-normalized` — score candidate outputs with per-assertion weights, get a line/word diff summary against the baseline, and fail below a configurable threshold. Text, JSON, and Markdown reports; `init` builds a snapshot from baseline runs. All local, zero dependencies.
