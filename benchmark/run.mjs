// Reproducible benchmark: run every labeled case in cases.json through
// evaluateAssertion and compare with the expected pass/fail.
// Usage: node benchmark/run.mjs [--write]   (--write refreshes results.json)
import { readFileSync, writeFileSync } from 'node:fs';
import { evaluateAssertion } from '../src/index.js';

const { cases } = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
let tp = 0, tn = 0, fp = 0, fn = 0;
const misses = [];
const byCategory = {};
const start = performance.now();
for (const c of cases) {
  const { pass } = evaluateAssertion(c.assertion, c.output);
  byCategory[c.category] ??= { cases: 0, correct: 0 };
  byCategory[c.category].cases += 1;
  if (pass === c.expectPass) byCategory[c.category].correct += 1;
  else misses.push(c.id);
  if (pass && c.expectPass) tp += 1;
  else if (!pass && !c.expectPass) tn += 1;
  else if (pass) fp += 1;
  else fn += 1;
}
const ms = performance.now() - start;
const precision = tp + fp ? tp / (tp + fp) : 1;
const recall = tp + fn ? tp / (tp + fn) : 1;
const results = {
  cases: cases.length, truePositives: tp, trueNegatives: tn,
  falsePositives: fp, falseNegatives: fn,
  accuracy: (tp + tn) / cases.length,
  precision, recall, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
  byCategory, misses,
};
console.log(`${cases.length} cases · accuracy ${results.accuracy.toFixed(4)} · precision ${precision.toFixed(4)} · recall ${recall.toFixed(4)} · F1 ${results.f1.toFixed(4)} · FP ${fp} · FN ${fn} · ${ms.toFixed(1)} ms total`);
if (misses.length) console.log('misses:', misses.join(', '));
if (process.argv.includes('--write')) {
  writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify(results, null, 2) + '\n');
}
process.exit(misses.length ? 1 : 0);
