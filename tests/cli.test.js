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
