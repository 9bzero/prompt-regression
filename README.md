# Did your prompt change break the output?

[![CI](https://github.com/9bzero/prompt-regression/actions/workflows/ci.yml/badge.svg)](https://github.com/9bzero/prompt-regression/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/9bzero/prompt-regression)](https://github.com/9bzero/prompt-regression/releases) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Node >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)

**Snapshot a prompt with the assertions its output must keep satisfying,
then score new outputs against them** — after a model upgrade, a prompt
tweak, or a temperature change — and fail CI when the weighted score drops
below your threshold.

- **No model calls:** you bring the outputs (any provider, a fixture, a
  log); scoring is deterministic, local, zero-dependency, no API key.
- **Arabic-aware:** an `arabic-normalized` assertion so vocalisation,
  hamza seating, ة/ه, and Arabic-Indic digits don't cause false alarms.
- **Flakiness, measured:** score repeated runs and see which assertions
  are stable-pass, stable-fail, or flaky, with pass rates.
- **Honest scope:** a regression gate, not a semantic judge — see
  [honest limits](#honest-limits).

**[Try it in your browser](https://9bzero.github.io/prompt-regression/)** —
the same library runs in your page; nothing is uploaded.

## 10-second demo

```bash
git clone https://github.com/9bzero/prompt-regression.git
cd prompt-regression
node src/cli.js examples/snapshot.json examples/candidate.json           # exits 0
node src/cli.js examples/snapshot.json examples/candidate-regressed.json # exits 1, prints why
```

Requires Node.js 18+. The npm name is reserved in `package.json`, but
until it is published, clone-and-run is the supported install path.

```text
$ prompt-regression examples/snapshot.json examples/candidate-regressed.json
✗ greeting-ar — score 0.3333 (1/3 assertions)
    ✗ [arabic-normalized] Arabic-normalized output does not contain "اهلا وسهلا بك يا ساره" (normalized output: "مرحبا كيف اساعدك").
    ✗ [contains] Output does not contain "سارة".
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

## Evidence, not adjectives

| Check | Published result |
| --- | ---: |
| Benchmark cases | 106 labeled assertion cases |
| Accuracy / precision / recall / F1 | 1.00 / 1.00 / 1.00 / 1.00 |
| False positives / false negatives | 0 / 0 |
| Assertion types | 12 |
| Tests | 40 passing |
| Dependencies | 0 |

Reproduce it: `node benchmark/run.mjs`. The corpus is synthetic and
published in [`benchmark/`](benchmark/), near-misses included, so treat
this as regression evidence that the matchers behave as documented —
not proof that an assertion suite captures output quality.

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
      "prompt": "اكتب تحية قصيرة لعميل اسمه سارة",
      "expected": "أهلاً وسهلاً بك يا سارة، كيف أقدر أساعدك اليوم؟",
      "assertions": [
        { "type": "arabic-normalized", "value": "اهلا وسهلا بك يا سارة" },
        { "type": "contains", "value": "سارة" },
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
| `contains-all` / `contains-any` | Output contains every / at least one of the strings in `value` (array) | Failures name the missing values |
| `starts-with` / `ends-with` | Output starts / ends with `value` | Same trim/case options |
| `regex` / `not-regex` | Output matches / must not match `value` | Optional `flags` (`i`, `m`, `s`, …) |
| `number-close` | First number in the output is within `tolerance` of `value` | Western and Arabic-Indic digits, thousands separators, Arabic decimal mark; pins prices, windows, counts without pinning wording |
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
{ "greeting-ar": "اهلا وسهلا بك يا سارة", "order-json": "{\"id\": 42, \"status\": \"shipped\"}" }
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
  [{ id: 'greeting', prompt: 'اكتب تحية لسارة', output: 'أهلاً وسهلاً بك يا سارة' }],
  { assertionType: 'arabic-normalized', threshold: 0.9 },
);

const result = compareOutputs(snapshot, { greeting: 'اهلا وسهلا بك يا سارة' });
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

## How it compares

[promptfoo](https://www.promptfoo.dev/) is the established tool here and
is stronger where it counts for large suites: it calls providers itself,
runs prompt × model matrices, and offers model-graded assertions,
red-teaming, and a results UI. If you need that, use it.

`prompt-regression` is the smaller end of the same idea: no provider
calls, no config matrix, no dependencies — a snapshot file of
deterministic assertions scored against outputs you already have, which
makes it usable offline, in restricted CI, and on logged production
outputs. Its one specialty promptfoo doesn't ship is Arabic-normalized
matching. The two also compose: collect outputs however you like, gate
them here.

## FAQ

**Does it call a model?** Never. It scores outputs you supply, so a run
costs nothing and gives the same result every time.

**Why not just exact-match everything?** Because wording drifts
legitimately. Pin the parts you depend on — a JSON field, a number, a
required phrase, a forbidden string — and let the rest move.

**What if my output is JSON inside prose?** `json-path` needs the whole
output to parse as JSON; for fenced or embedded JSON, assert with
`regex`/`contains` on the fields, or extract before scoring.

**How many runs make flakiness meaningful?** Two runs can only say
pass rates of 0, 0.5, or 1. Five or more start to separate a coin flip
from a rare slip; `--max-flaky` lets CI enforce whichever bar you set.

**Can a snapshot execute code?** No. Assertions are data: a safe
JSON-path subset, no custom functions, no shell. Regexes are the one
sharp edge — a catastrophic pattern runs locally against your outputs,
so review snapshots like code.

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
node benchmark/run.mjs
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
