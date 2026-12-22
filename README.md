# prompt-regression

[![CI](https://github.com/9bzero/prompt-regression/actions/workflows/ci.yml/badge.svg)](https://github.com/9bzero/prompt-regression/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/9bzero/prompt-regression)](https://github.com/9bzero/prompt-regression/releases) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Node >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)

Snapshot a prompt **with the assertions its output must keep satisfying**,
then score candidate outputs against them — after a model upgrade, a prompt
tweak, or a temperature change — and fail CI when the weighted score drops
below your threshold.

Zero dependencies, Node ≥ 18, **no API key and no network**. It never calls
a model: you bring the outputs (from any provider, a fixture, or a log), it
tells you deterministically what broke. That makes it a regression gate, not
a semantic judge — see [honest limits](#honest-limits).

```bash
node src/cli.js examples/snapshot.json examples/candidate.json           # exits 0
node src/cli.js examples/snapshot.json examples/candidate-regressed.json # exits 1, prints why
```

```text
$ prompt-regression examples/snapshot.json examples/candidate-regressed.json
✗ greeting-ar — score 0.3333 (1/3 assertions)
    ✗ [arabic-normalized] Arabic-normalized output does not contain "اهلا وسهلا بك يا سلطان" (normalized output: "مرحبا كيف اساعدك").
    ✗ [contains] Output does not contain "سلطان".
    diff: 1 line(s) added, 1 removed, similarity 0.1667
✗ order-json — score 0.3333 (1/3 assertions)
    ✗ [json-path] Path $.status is "pending", expected "shipped".
    ✗ [json-path] Path $.items[0].sku is missing from the JSON output.
✗ refund-policy — score 0 (0/2 assertions)
    ✗ [exact] Expected exactly "Refunds are available within 30 days of purchase.", got "Refunds are available within 14 days of purchase.".
    ✗ [regex] Output does not match /\b30 days\b/.
    diff: 1 line(s) added, 1 removed, similarity 0.875
FAIL — score 0.2222 vs threshold 0.8; 0/3 cases, 2/8 assertions passed.
```

## Try it in your browser

Open the [live playground](https://9bzero.github.io/prompt-regression/) — the same library code runs locally in your browser, with no API key and no data sent anywhere.

## Snapshot format

A snapshot is JSON you commit next to your prompts. Each case keeps the
prompt (for humans and future re-runs), an optional baseline `expected`
output (used for the diff summary), and its assertions:

```json
{
  "version": 1,
  "name": "support-replies",
  "threshold": 0.8,
  "cases": [
    {
      "id": "greeting-ar",
      "prompt": "اكتب تحية قصيرة لعميل اسمه سلطان",
      "expected": "أهلاً وسهلاً بك يا سلطان، كيف أقدر أساعدك اليوم؟",
      "assertions": [
        { "type": "arabic-normalized", "value": "اهلا وسهلا بك يا سلطان" },
        { "type": "contains", "value": "سلطان" },
        { "type": "not-contains", "value": "TODO" }
      ]
    },
    {
      "id": "order-json",
      "prompt": "Return the order as JSON with id and status fields",
      "assertions": [
        { "type": "json-path", "path": "$.status", "value": "shipped" },
        { "type": "json-path", "path": "$.items[0].sku" },
        { "type": "regex", "value": "\"id\"\\s*:\\s*\\d+" }
      ]
    }
  ]
}
```

Start from real baseline runs instead of writing assertions by hand:

```bash
node src/cli.js init examples/baseline.json --threshold 0.9 > snapshot.json
# baseline.json: [{ "id": "greeting-ar", "prompt": "…", "output": "…" }]
# --type exact (default) | contains | arabic-normalized
```

## Assertions

| Type | Passes when | Notes |
|---|---|---|
| `exact` | Output equals `value` | Trims surrounding whitespace; `caseSensitive: false` and `trim: false` available |
| `contains` / `not-contains` | Output contains / must not contain `value` | Same trim/case options |
| `regex` | Output matches `value` | Optional `flags` (`i`, `m`, `s`, …) |
| `json-path` | Value at `path` deep-equals `value`, or exists when `value` is omitted | `$.user.name`, `$.items[0].sku`, `$['weird key']`; no wildcards/filters. Non-JSON output fails the assertion, not the run |
| `arabic-normalized` | Normalized output contains `value` (or equals it with `"mode": "exact"`) | Strips diacritics/tatweel, unifies أإآ→ا, ى→ي, ة→ه, ؤ→و, ئ→ي, Arabic-Indic digits→Western, drops punctuation |

Every assertion accepts a `weight` (default 1). A case's score and the
overall score are weight-averaged pass rates between 0 and 1. The run
passes when the overall score is **≥ threshold** (CLI `--threshold`, else
the snapshot's `threshold`, else 1 — strict by default).

Aliases (`equals`, `includes`, `arabic`, …) are accepted and reported under
their canonical type.

## Candidate format

Any of these shapes, keyed by case id:

```json
{ "greeting-ar": "اهلا وسهلا بك يا سلطان", "order-json": "{\"id\": 42, \"status\": \"shipped\"}" }
```

```json
[{ "id": "greeting-ar", "output": "…" }, { "id": "order-json", "output": "…" }]
```

`{ "outputs": … }` / `{ "results": … }` wrappers around either shape also
work, as does a bare string for a one-case snapshot. A missing candidate
fails its case and is named in the report; extra candidates are reported
and ignored.

## Repeated runs and flaky assertions

A single run hides instability when the model is non-deterministic
(temperature > 0, retries, a canary fleet). Score several runs of the
same snapshot and every assertion is classified across runs as
**stable-pass** (passed every run), **stable-fail** (passed none), or
**flaky** (passed some), with its pass rate:

```bash
node src/cli.js examples/snapshot.json examples/candidate.json --repeat examples/candidate-run2.json
```

```text
✓ greeting-ar — mean score 1 (min 1, max 1), passed 2/2 runs
~ order-json — mean score 0.8333 (min 0.6667, max 1), passed 1/2 runs
    ~ [json-path] flaky: passed 1/2 runs (pass rate 0.5)
~ refund-policy — mean score 0.5 (min 0, max 1), passed 1/2 runs
    ~ [exact] flaky: passed 1/2 runs (pass rate 0.5)
    ~ [regex] flaky: passed 1/2 runs (pass rate 0.5)
FAIL — mean score 0.7778 vs threshold 0.8 over 2 runs (min 0.5556, max 1, stddev 0.2222); 3 flaky assertion(s) in 2 case(s), 0 stable failure(s).
```

The gate is the **mean** score against the threshold. Add
`--max-flaky <n>` to also fail when more than `n` assertions are flaky,
so a suite that passes on average can still fail CI for being unstable
(`--max-flaky 0` means no instability tolerated). `--repeat` is
repeatable — one flag per extra run — and works with `--json` and
`--markdown`. A case missing from a run counts as failing that run.

## CLI

```text
prompt-regression <snapshot.json> <candidate.json> [options]
prompt-regression <snapshot.json> --output "<text>"     (one-case snapshot)
prompt-regression <snapshot.json> <candidate.json> --repeat <run2.json> [--max-flaky <n>]
cat candidate.json | prompt-regression <snapshot.json>
prompt-regression init <baseline.json> [--type …] [--threshold <0-1>]

  --json               full result as JSON (per-case scores, assertions, diffs)
  --markdown           Markdown report, ready to paste into a PR comment
  --format <fmt>       text (default) | json | markdown
  --threshold <0-1>    fail below this weighted score
  --repeat <file>      add another candidate run (repeatable); report
                       mean/min/max score and flaky assertions
  --max-flaky <n>      with --repeat, fail above n flaky assertions
```

Exit codes: **0** score ≥ threshold · **1** below threshold · **2**
usage/file/parse error — drop it in CI after the job that collects outputs:

```yaml
- run: node src/cli.js prompts/snapshot.json outputs/candidate.json --threshold 0.9 --markdown >> "$GITHUB_STEP_SUMMARY"
```

Failing cases also carry a diff summary against the baseline `expected`
text (lines added/removed, word-level similarity) in text, Markdown, and
JSON output.

## Library

```js
import { compareOutputs, createSnapshot, normalizeArabic } from 'prompt-regression';

const snapshot = createSnapshot(
  [{ id: 'greeting', prompt: 'اكتب تحية لسلطان', output: 'أهلاً وسهلاً بك يا سلطان' }],
  { assertionType: 'arabic-normalized', threshold: 0.9 },
);

const result = compareOutputs(snapshot, { greeting: 'اهلا وسهلا بك يا سلطان' });
if (!result.ok) console.error(result.score, result.cases[0].assertions);
```

`compareRepeated(snapshot, runs, { threshold, maxFlakyAssertions })`
scores several runs at once and returns per-assertion stability
(`stable-pass` / `stable-fail` / `flaky`, pass rates), per-case and
overall mean/min/max scores, and the score standard deviation;
`formatRepeatReport` and `formatRepeatMarkdown` render it.
`evaluateAssertion`, `validateSnapshot`, `diffSummary`, `getJsonPath`,
`formatReport`, and `formatMarkdown` are also exported, with TypeScript
declarations included.

## Honest limits

- **Not a semantic judge.** Assertions are deterministic string/JSON
  checks. A fluent but wrong answer that happens to contain the required
  substring passes; a correct paraphrase that drops it fails. Choose
  assertions that pin the parts of the output you actually depend on
  (fields, numbers, required phrases, forbidden text), and pair this with
  human or model-graded review where meaning matters.
- **Arabic normalization is lossy.** ة/ه and ى/ي distinctions are erased
  and punctuation is dropped, by design, so vocalisation and hamza seating
  don't cause false regressions. Don't use it where those distinctions
  carry meaning.
- **JSON-path is a safe subset** (`$.key`, `[index]`, `['key']`) — no
  wildcards, filters, or recursion, so a snapshot can't smuggle in a query
  language.
- **Flaky means unstable, not wrong.** A flaky assertion passed some
  runs and failed others; whether that is a prompt problem, a sampling
  setting, or an over-tight assertion is still your call. More runs make
  the pass rates meaningful — two runs can only say 0, 0.5, or 1.
- **Regexes are yours.** A catastrophic-backtracking pattern in a snapshot
  will run against candidate outputs locally; treat snapshot files like
  code you review, because they are.

## Development

```bash
node --test
```

## License

MIT

## Related tools

Part of a small local-first toolkit for Arabic AI workflows:

- [arabic-prompt-check](https://github.com/9bzero/arabic-prompt-check) — lint Arabic prompts before they reach a model.
- [ai-output-validator](https://github.com/9bzero/ai-output-validator) — validate structured model output and flag leaks.
- [rag-eval-lite](https://github.com/9bzero/rag-eval-lite) — measure retrieval quality locally.
- [rtl-check](https://github.com/9bzero/rtl-check) — catch Arabic/BiDi and RTL CSS problems.
- [env-check](https://github.com/9bzero/env-check) — validate environment and LLM configuration safely.
