# Changelog

## 0.1.0

- Initial release: `compareOutputs`/`runRegression`, `createSnapshot`, `evaluateAssertion`, `validateSnapshot`, `normalizeArabic`, `diffSummary`, `getJsonPath`, and a CI-friendly CLI.
- Snapshot a prompt with expected-output assertions — `exact`, `contains`, `not-contains`, `regex`, `json-path`, and `arabic-normalized` — score candidate outputs with per-assertion weights, get a line/word diff summary against the baseline, and fail below a configurable threshold. Text, JSON, and Markdown reports; `init` builds a snapshot from baseline runs. All local, zero dependencies.
