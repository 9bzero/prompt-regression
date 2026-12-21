import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareOutputs, createSnapshot, diffSummary, evaluateAssertion,
  formatMarkdown, formatReport, getJsonPath, normalizeArabic, validateSnapshot,
} from '../src/index.js';

const snapshot = {
  threshold: 0.8,
  cases: [
    {
      id: 'greeting', prompt: 'اكتب تحية لسلطان',
      expected: 'أهلاً وسهلاً بك يا سلطان',
      assertions: [
        { type: 'arabic-normalized', value: 'اهلا وسهلا بك يا سلطان' },
        { type: 'contains', value: 'سلطان' },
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
    greeting: 'اهلا وسهلا بك يا سلطان، كيف اساعدك؟',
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
  const r = compareOutputs(snapshot, { greeting: 'اهلا وسهلا بك يا سلطان', mystery: '?' }, { threshold: 0 });
  assert.deepEqual(r.summary.missingCandidates, ['order']);
  assert.deepEqual(r.summary.extraCandidates, ['mystery']);
  assert.equal(r.cases.find((c) => c.id === 'order').ok, false);
});

test('candidate shapes: array, outputs wrapper, single string', () => {
  const byArray = compareOutputs(snapshot, [
    { id: 'greeting', output: 'اهلا وسهلا بك يا سلطان' },
    { id: 'order', output: '{"id": 1, "status": "shipped"}' },
  ]);
  assert.equal(byArray.score, 1);
  const wrapped = compareOutputs(snapshot, { outputs: { greeting: 'اهلا وسهلا بك يا سلطان', order: '{"id": 1, "status": "shipped"}' } });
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
  const r = compareOutputs(snapshot, { greeting: 'مرحبا يا سلطان', order: '{"id": 1, "status": "shipped"}' });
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
