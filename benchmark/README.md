# Benchmark

106 labeled cases: one assertion, one candidate output, and the pass/fail
that output should get. Categories cover every assertion type, including
Arabic orthographic variants (hamza seating, ة/ه, ى/ي, tatweel,
vocalisation, Arabic-Indic digits) and near-misses that must fail — a
changed refund window, a missing JSON field, a number outside tolerance.

```bash
node benchmark/run.mjs          # print metrics, exit 1 on any miss
node benchmark/run.mjs --write  # also refresh results.json
```

Current snapshot: **106 cases, accuracy 1.00, precision 1.00, recall
1.00, zero false positives, zero false negatives** (see
[`results.json`](results.json)).

Honest scope: the corpus is synthetic and small, and deterministic
assertions either match or they do not — this is regression evidence
that the matchers behave as documented, not evidence that any given
assertion suite captures output quality. That part is still on whoever
writes the assertions. Cases that should pass or fail differently are
welcome as issues with the smallest example.
