import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'src', 'cli.js');
const ex = (name) => join(root, 'examples', name);
const run = (args, input) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input });

test('CLI passes the good candidate (exit 0)', () => {
  const r = run([ex('snapshot.json'), ex('candidate.json')]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /PASS — score 1 vs threshold 0\.8/);
});

test('CLI fails the regressed candidate (exit 1) and names failures', () => {
  const r = run([ex('snapshot.json'), ex('candidate-regressed.json')]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL/);
  assert.match(r.stdout, /\[json-path\] Path \$\.status is "pending"/);
});

test('CLI --json emits the full result', () => {
  const r = run([ex('snapshot.json'), ex('candidate.json'), '--json']);
  assert.equal(r.status, 0);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.score, 1);
  assert.equal(parsed.cases.length, 3);
});

test('CLI --markdown emits a PR-ready report', () => {
  const r = run([ex('snapshot.json'), ex('candidate-regressed.json'), '--markdown']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /## Prompt regression: ❌ FAIL/);
  assert.match(r.stdout, /### Diff summary/);
});

test('CLI --threshold overrides the snapshot threshold', () => {
  const r = run([ex('snapshot.json'), ex('candidate-regressed.json'), '--threshold', '0']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /threshold 0;/);
});

test('CLI reads candidate JSON from stdin', () => {
  const r = run([ex('snapshot.json')], JSON.stringify({
    'greeting-ar': 'اهلا وسهلا بك يا سلطان',
    'order-json': '{"id": 1, "status": "shipped", "items": [{"sku": "x"}]}',
    'refund-policy': 'Refunds are available within 30 days of purchase.',
  }));
  assert.equal(r.status, 0, r.stderr);
});

test('CLI init builds a snapshot from a baseline', () => {
  const out = execFileSync(process.execPath, [cli, 'init', ex('baseline.json'), '--threshold', '0.9'], { encoding: 'utf8' });
  const snap = JSON.parse(out);
  assert.equal(snap.threshold, 0.9);
  assert.equal(snap.cases.length, 2);
  assert.equal(snap.cases[0].assertions[0].type, 'exact');
});

test('CLI usage and file errors exit 2', () => {
  assert.equal(run(['--nope']).status, 2);
  assert.equal(run([ex('missing.json'), ex('candidate.json')]).status, 2);
  assert.equal(run([ex('snapshot.json'), ex('candidate.json'), '--threshold', '2']).status, 2);
  assert.equal(run(['--help']).status, 0);
});

test('CLI --repeat scores several runs and reports flaky assertions', () => {
  const r = run([ex('snapshot.json'), ex('candidate.json'), '--repeat', ex('candidate-run2.json')]);
  assert.equal(r.status, 1); // mean 0.7778 < snapshot threshold 0.8
  assert.match(r.stdout, /~ order-json — mean score 0\.8333/);
  assert.match(r.stdout, /\[json-path\] flaky: passed 1\/2 runs/);
  assert.match(r.stdout, /FAIL — mean score 0\.7778 vs threshold 0\.8 over 2 runs/);
  assert.match(r.stdout, /3 flaky assertion\(s\) in 2 case\(s\)/);
});

test('CLI --max-flaky fails a passing mean when assertions are unstable', () => {
  const args = [ex('snapshot.json'), ex('candidate.json'), '--repeat', ex('candidate-run2.json'), '--threshold', '0.7'];
  assert.equal(run(args).status, 0);
  const gated = run([...args, '--max-flaky', '0']);
  assert.equal(gated.status, 1);
  assert.match(gated.stdout, /exceed the limit of 0/);
  assert.equal(run([...args, '--max-flaky', '3']).status, 0);
});

test('CLI --repeat supports --json and --markdown; misuse exits 2', () => {
  const json = run([ex('snapshot.json'), ex('candidate.json'), '--repeat', ex('candidate-run2.json'), '--json']);
  assert.equal(json.status, 1);
  const parsed = JSON.parse(json.stdout);
  assert.equal(parsed.summary.runs, 2);
  assert.equal(parsed.summary.flakyAssertions, 3);
  assert.equal(parsed.meanScore, 0.7778);
  const md = run([ex('snapshot.json'), ex('candidate.json'), '--repeat', ex('candidate-run2.json'), '--markdown']);
  assert.match(md.stdout, /## Prompt regression \(repeated runs\)/);
  assert.match(md.stdout, /### Flaky assertions/);
  assert.equal(run([ex('snapshot.json'), '--repeat', ex('candidate.json')]).status, 2);
  assert.equal(run([ex('snapshot.json'), ex('candidate.json'), '--max-flaky', '0']).status, 2);
  assert.equal(run([ex('snapshot.json'), ex('candidate.json'), '--repeat', ex('missing.json')]).status, 2);
  assert.equal(run([ex('snapshot.json'), ex('candidate.json'), '--repeat', ex('candidate-run2.json'), '--max-flaky', '-1']).status, 2);
});
