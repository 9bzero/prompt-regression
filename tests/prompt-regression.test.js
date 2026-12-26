import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareOutputs, compareRepeated, createSnapshot, diffSummary, evaluateAssertion,
  formatMarkdown, formatRepeatMarkdown, formatRepeatReport, formatReport,
  getJsonPath, normalizeArabic, validateSnapshot,
} from '../src/index.js';

const snapshot = {
  threshold: 0.8,
  cases: [
    {
      id: 'greeting', prompt: 'اكتب تحية لسارة',
      expected: 'أهلاً وسهلاً بك يا سارة',
      assertions: [
        { type: 'arabic-normalized', value: 'اهلا وسهلا بك يا سارة' },
        { type: 'contains', value: 'سارة' },
      ],
    },
    {
      id: 'order', prompt: 'Return order JSON',
      assertions: [
        { type: 'json-path', path: '$.status', value: 'shipped' },
        { type: 'regex', value: '"id"\\s*:\\s*\\d+' },
      ],
    },
  ],
};

test('exact passes with surrounding whitespace, fails on different text', () => {
  assert.equal(evaluateAssertion({ type: 'exact', value: 'Hello.' }, '  Hello.\n').pass, true);
  assert.equal(evaluateAssertion({ type: 'exact', value: 'Hello.' }, 'Hello!').pass, false);
  assert.equal(evaluateAssertion({ type: 'exact', value: 'Hello.', caseSensitive: false }, 'hello.').pass, true);
});

test('contains and not-contains', () => {
  assert.equal(evaluateAssertion({ type: 'contains', value: '30 days' }, 'within 30 days.').pass, true);
  assert.equal(evaluateAssertion({ type: 'contains', value: '30 days' }, 'within 14 days.').pass, false);
  assert.equal(evaluateAssertion({ type: 'not-contains', value: 'TODO' }, 'all done').pass, true);
  assert.equal(evaluateAssertion({ type: 'not-contains', value: 'TODO' }, 'TODO: fix').pass, false);
});

test('regex with flags', () => {
  assert.equal(evaluateAssertion({ type: 'regex', value: '^refunds?\\b', flags: 'i' }, 'Refund policy').pass, true);
  assert.equal(evaluateAssertion({ type: 'regex', value: '^refunds?\\b' }, 'Refund policy').pass, false);
});

test('invalid regex and unknown type throw', () => {
  assert.throws(() => evaluateAssertion({ type: 'regex', value: '([' }, 'x'), /Invalid regex/);
  assert.throws(() => evaluateAssertion({ type: 'semantic', value: 'x' }, 'x'), /Unknown assertion type/);
});

test('json-path value, existence, index and bracket keys', () => {
  const out = JSON.stringify({ status: 'shipped', items: [{ sku: 'BK-1' }], 'weird key': 7 });
  assert.equal(evaluateAssertion({ type: 'json-path', path: '$.status', value: 'shipped' }, out).pass, true);
  assert.equal(evaluateAssertion({ type: 'json-path', path: '$.status', value: 'pending' }, out).pass, false);
  assert.equal(evaluateAssertion({ type: 'json-path', path: '$.items[0].sku' }, out).pass, true);
  assert.equal(evaluateAssertion({ type: 'json-path', path: "$['weird key']", value: 7 }, out).pass, true);
  assert.equal(evaluateAssertion({ type: 'json-path', path: '$.missing' }, out).pass, false);
});

test('json-path deep-equals objects and accepts parsed candidate objects', () => {
  assert.equal(evaluateAssertion({ type: 'json-path', path: '$.meta', value: { a: [1, 2] } }, { meta: { a: [1, 2] } }).pass, true);
  assert.equal(evaluateAssertion({ type: 'json-path', path: '$.meta', value: { a: [2, 1] } }, { meta: { a: [1, 2] } }).pass, false);
});

test('json-path on non-JSON output fails instead of throwing', () => {
  const r = evaluateAssertion({ type: 'json-path', path: '$.status', value: 'shipped' }, 'not json');
  assert.equal(r.pass, false);
  assert.match(r.message, /not valid JSON/);
});

test('json-path rejects wildcards and filters', () => {
  assert.throws(() => getJsonPath({ a: [1] }, '$.a[*]'), /Unsupported json-path/);
  assert.throws(() => getJsonPath({ a: 1 }, '$..a'), /Unsupported json-path/);
});

test('normalizeArabic strips diacritics and unifies letter forms', () => {
  assert.equal(normalizeArabic('أَهْلاً وَسَهْلاً'), 'اهلا وسهلا');
  assert.equal(normalizeArabic('المدرسة الكبرى'), 'المدرسه الكبري');
  assert.equal(normalizeArabic('السعر ١٢٣ ريالاً'), 'السعر 123 ريالا');
  assert.equal(normalizeArabic('مــرحبا!'), 'مرحبا');
});

test('arabic-normalized contains and exact modes', () => {
  assert.equal(evaluateAssertion({ type: 'arabic-normalized', value: 'اهلا وسهلا' }, 'أهلاً وسهلاً بك').pass, true);
  assert.equal(evaluateAssertion({ type: 'arabic-normalized', value: 'اهلا وسهلا', mode: 'exact' }, 'أهلاً وسهلاً بك').pass, false);
  assert.equal(evaluateAssertion({ type: 'arabic-normalized', value: 'اهلا وسهلا', mode: 'exact' }, 'أهلاً وسهلاً').pass, true);
});

test('compareOutputs scores a fully passing candidate at 1', () => {
  const r = compareOutputs(snapshot, {
    greeting: 'اهلا وسهلا بك يا سارة، كيف اساعدك؟',
    order: '{"id": 42, "status": "shipped"}',
  });
  assert.equal(r.ok, true);
  assert.equal(r.score, 1);
  assert.equal(r.summary.passedCases, 2);
});

test('threshold decides pass/fail on partial scores', () => {
  const candidate = { greeting: 'مرحبا', order: '{"id": 42, "status": "shipped"}' };
  const strict = compareOutputs(snapshot, candidate); // 2/4 assertions = 0.5 < 0.8
  assert.equal(strict.score, 0.5);
  assert.equal(strict.ok, false);
  assert.equal(compareOutputs(snapshot, candidate, { threshold: 0.5 }).ok, true);
});

test('weights move the score', () => {
  const snap = { cases: [{ id: 'a', assertions: [
    { type: 'contains', value: 'yes', weight: 3 },
    { type: 'contains', value: 'nope', weight: 1 },
  ] }] };
  const r = compareOutputs(snap, { a: 'yes indeed' }, { threshold: 0.7 });
  assert.equal(r.score, 0.75);
  assert.equal(r.ok, true);
});

test('missing candidate fails its case; extra candidates are reported, not fatal', () => {
  const r = compareOutputs(snapshot, { greeting: 'اهلا وسهلا بك يا سارة', mystery: '?' }, { threshold: 0 });
  assert.deepEqual(r.summary.missingCandidates, ['order']);
  assert.deepEqual(r.summary.extraCandidates, ['mystery']);
  assert.equal(r.cases.find((c) => c.id === 'order').ok, false);
});

test('candidate shapes: array, outputs wrapper, single string', () => {
  const byArray = compareOutputs(snapshot, [
    { id: 'greeting', output: 'اهلا وسهلا بك يا سارة' },
    { id: 'order', output: '{"id": 1, "status": "shipped"}' },
  ]);
  assert.equal(byArray.score, 1);
  const wrapped = compareOutputs(snapshot, { outputs: { greeting: 'اهلا وسهلا بك يا سارة', order: '{"id": 1, "status": "shipped"}' } });
  assert.equal(wrapped.score, 1);
  const one = { cases: [{ id: 'only', assertions: [{ type: 'exact', value: 'hi' }] }] };
  assert.equal(compareOutputs(one, 'hi').ok, true);
  assert.throws(() => compareOutputs(snapshot, 'hi'), /one-case/);
});

test('diff summary counts lines and similarity', () => {
  const d = diffSummary('line one\nline two\nline three', 'line one\nline 2\nline three\nline four');
  assert.equal(d.unchangedLines, 2);
  assert.equal(d.removedLineCount, 1);
  assert.equal(d.addedLineCount, 2);
  assert.ok(d.similarity > 0 && d.similarity < 1);
  assert.equal(diffSummary('same text', 'same text').similarity, 1);
});

test('case result carries a diff against expected', () => {
  const r = compareOutputs(snapshot, { greeting: 'مرحبا يا سارة', order: '{"id": 1, "status": "shipped"}' });
  const greeting = r.cases[0];
  assert.ok(greeting.diff);
  assert.ok(greeting.diff.similarity < 1);
});

test('createSnapshot pins baseline outputs and round-trips', () => {
  const snap = createSnapshot([
    { id: 'a', prompt: 'Say hi', output: 'hi there' },
    { prompt: 'Say bye', output: 'bye' },
  ], { threshold: 0.9, name: 'greetings' });
  assert.equal(snap.cases[1].id, 'case-2');
  assert.equal(snap.threshold, 0.9);
  assert.equal(compareOutputs(snap, { a: 'hi there', 'case-2': 'bye' }).ok, true);
  assert.equal(compareOutputs(snap, { a: 'hello', 'case-2': 'bye' }).ok, false);
});

test('validateSnapshot catches duplicate ids and empty assertions', () => {
  const bad = { cases: [
    { id: 'a', assertions: [{ type: 'exact', value: 'x' }] },
    { id: 'a', assertions: [] },
  ] };
  const { ok, errors } = validateSnapshot(bad);
  assert.equal(ok, false);
  assert.ok(errors.some((e) => /Duplicate case id/.test(e)));
  assert.ok(errors.some((e) => /assertions/.test(e)));
  assert.throws(() => compareOutputs(bad, {}), /Invalid snapshot/);
});

test('formatReport and formatMarkdown summarize pass and failures', () => {
  const r = compareOutputs(snapshot, { greeting: 'مرحبا', order: '{"id": 1, "status": "pending"}' });
  const text = formatReport(r);
  assert.match(text, /FAIL — score 0\.25 vs threshold 0\.8/);
  assert.match(text, /\[arabic-normalized\]/);
  const md = formatMarkdown(r);
  assert.match(md, /## Prompt regression: ❌ FAIL/);
  assert.match(md, /\| greeting \| ❌ \|/);
  assert.match(md, /### Failures/);
});

test('aliases resolve to canonical types', () => {
  assert.equal(evaluateAssertion({ type: 'equals', value: 'x' }, 'x').type, 'exact');
  assert.equal(evaluateAssertion({ type: 'arabic', value: 'مرحبا' }, 'مَرْحَبًا').pass, true);
});

test('compareRepeated classifies assertions as stable-pass, stable-fail, or flaky', () => {
  const snap = { threshold: 0.5, cases: [
    { id: 'a', assertions: [
      { type: 'contains', value: 'sometimes' },
      { type: 'contains', value: 'always' },
      { type: 'contains', value: 'never' },
    ] },
    { id: 'b', assertions: [{ type: 'exact', value: 'done' }] },
  ] };
  const r = compareRepeated(snap, [
    { a: 'sometimes always', b: 'done' },
    { a: 'always', b: 'done' },
    { a: 'sometimes always', b: 'done' },
  ]);
  assert.deepEqual(r.cases[0].assertions.map((a) => a.status), ['flaky', 'stable-pass', 'stable-fail']);
  assert.equal(r.cases[0].assertions[0].passes, 2);
  assert.equal(r.cases[0].assertions[0].passRate, 0.6667);
  assert.equal(r.cases[0].flaky, true);
  assert.equal(r.cases[1].flaky, false);
  assert.equal(r.cases[1].passRate, 1);
  assert.equal(r.summary.flakyAssertions, 1);
  assert.equal(r.summary.stableFailAssertions, 1);
  assert.equal(r.summary.flakyCases, 1);
  assert.equal(r.runs.length, 3);
  assert.ok(r.minScore < r.meanScore && r.meanScore < r.maxScore);
  assert.ok(r.scoreStdDev > 0);
});

test('compareRepeated gates on mean score and optionally on flaky count', () => {
  const snap = { cases: [{ id: 'a', assertions: [{ type: 'contains', value: 'yes' }] }] };
  const runs = [{ a: 'yes' }, { a: 'no' }, { a: 'yes' }, { a: 'yes' }];
  // Mean 0.75 passes a 0.7 threshold, but one assertion is flaky.
  assert.equal(compareRepeated(snap, runs, { threshold: 0.7 }).ok, true);
  assert.equal(compareRepeated(snap, runs, { threshold: 0.7, maxFlakyAssertions: 0 }).ok, false);
  assert.equal(compareRepeated(snap, runs, { threshold: 0.7, maxFlakyAssertions: 1 }).ok, true);
  assert.equal(compareRepeated(snap, runs, { threshold: 0.8 }).ok, false);
  // Identical runs are never flaky.
  const stable = compareRepeated(snap, [{ a: 'yes' }, { a: 'yes' }]);
  assert.equal(stable.ok, true);
  assert.equal(stable.scoreStdDev, 0);
  assert.equal(stable.summary.flakyAssertions, 0);
});

test('compareRepeated counts a missing candidate as failing that run and validates input', () => {
  const snap = { cases: [
    { id: 'a', assertions: [{ type: 'exact', value: 'x' }] },
    { id: 'b', assertions: [{ type: 'exact', value: 'y' }] },
  ] };
  const r = compareRepeated(snap, [{ a: 'x', b: 'y' }, { a: 'x' }], { threshold: 0 });
  assert.deepEqual(r.summary.missingCandidates, ['b']);
  assert.equal(r.cases[1].assertions[0].status, 'flaky');
  assert.throws(() => compareRepeated(snap, []), /non-empty array/);
  assert.throws(() => compareRepeated(snap, 'nope'), /non-empty array/);
  assert.throws(() => compareRepeated(snap, [{ a: 'x' }], { maxFlakyAssertions: -1 }), /non-negative integer/);
  assert.throws(() => compareRepeated(snap, [{ a: 'x' }], { maxFlakyAssertions: 0.5 }), /non-negative integer/);
});

test('formatRepeatReport and formatRepeatMarkdown name flaky assertions', () => {
  const snap = { threshold: 0.7, cases: [{ id: 'a', assertions: [
    { type: 'contains', value: 'yes' },
    { type: 'contains', value: 'never' },
  ] }] };
  const r = compareRepeated(snap, [{ a: 'yes' }, { a: 'no' }], { maxFlakyAssertions: 0 });
  const text = formatRepeatReport(r);
  assert.match(text, /~ a — mean score 0\.25/);
  assert.match(text, /\[contains\] flaky: passed 1\/2 runs/);
  assert.match(text, /\[contains\] failed all 2 runs/);
  assert.match(text, /FAIL — mean score 0\.25 vs threshold 0\.7 over 2 runs/);
  assert.match(text, /exceed the limit of 0/);
  const md = formatRepeatMarkdown(r);
  assert.match(md, /## Prompt regression \(repeated runs\): ❌ FAIL/);
  assert.match(md, /### Flaky assertions/);
  assert.match(md, /### Stable failures/);
});

test('playground ships a synced local copy of the library (no CDN dependency)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const docsCopy = readFileSync(new URL('../docs/prompt-regression.js', import.meta.url), 'utf8');
  assert.equal(docsCopy, src, 'docs/prompt-regression.js must match src/index.js — copy it over after editing the library');
  const page = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.match(page, /import\('\.\/prompt-regression\.js'\)/);
});

test('contains-all / contains-any / starts-with / ends-with / not-regex', () => {
  assert.equal(evaluateAssertion({ type: 'contains-all', value: ['price', 'tax'] }, 'price + tax').pass, true);
  const miss = evaluateAssertion({ type: 'contains-all', value: ['price', 'tax'] }, 'price only');
  assert.equal(miss.pass, false);
  assert.deepEqual(miss.missing, ['tax']);
  assert.equal(evaluateAssertion({ type: 'contains-any', value: ['x', 'y'] }, 'only y').pass, true);
  assert.equal(evaluateAssertion({ type: 'contains-any', value: ['x', 'y'] }, 'neither').pass, false);
  assert.throws(() => evaluateAssertion({ type: 'contains-all', value: 'x' }, 'x'), /non-empty array/);
  assert.equal(evaluateAssertion({ type: 'starts-with', value: 'Dear' }, 'Dear customer').pass, true);
  assert.equal(evaluateAssertion({ type: 'ends-with', value: 'شكراً لك' }, 'تم، شكراً لك').pass, true);
  assert.equal(evaluateAssertion({ type: 'not-regex', value: '\\bTODO\\b' }, 'all done').pass, true);
  assert.equal(evaluateAssertion({ type: 'not-regex', value: '\\bTODO\\b' }, 'TODO: fix').pass, false);
});

test('number-close reads Western and Arabic-Indic numbers with tolerance', () => {
  assert.equal(evaluateAssertion({ type: 'number-close', value: 30 }, 'within 30 days').pass, true);
  assert.equal(evaluateAssertion({ type: 'number-close', value: 30 }, 'within 14 days').pass, false);
  assert.equal(evaluateAssertion({ type: 'number-close', value: 99.5, tolerance: 0.5 }, 'total 99.9').pass, true);
  assert.equal(evaluateAssertion({ type: 'number-close', value: 2026 }, 'سنة ٢٠٢٦').pass, true);
  assert.equal(evaluateAssertion({ type: 'number-close', value: 1234 }, 'المبلغ ١٬٢٣٤ ريال').pass, true);
  assert.equal(evaluateAssertion({ type: 'number-close', value: 10 }, 'no digits').pass, false);
  assert.throws(() => evaluateAssertion({ type: 'number-close', value: 'x' }, '1'), /numeric value/);
});

test('benchmark corpus is labeled and fully reproduced', async () => {
  const { readFileSync } = await import('node:fs');
  const { cases } = JSON.parse(readFileSync(new URL('../benchmark/cases.json', import.meta.url), 'utf8'));
  assert.ok(cases.length >= 100);
  for (const c of cases) {
    assert.equal(evaluateAssertion(c.assertion, c.output).pass, c.expectPass, c.id);
  }
});
