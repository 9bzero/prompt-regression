#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { compareOutputs, compareRepeated, createSnapshot, formatMarkdown, formatRepeatMarkdown, formatRepeatReport, formatReport } from './index.js';

const HELP = `prompt-regression — score candidate LLM outputs against a prompt snapshot (local, no API key)

Usage:
  prompt-regression <snapshot.json> <candidate.json> [options]
  prompt-regression <snapshot.json> --output "<text>" [options]   (one-case snapshot)
  prompt-regression <snapshot.json> --output-file <file> [options]
  cat candidate.json | prompt-regression <snapshot.json> [options]
  prompt-regression <snapshot.json> <candidate.json> --repeat <candidate.json> [...]
  prompt-regression init <baseline.json> [--type exact|contains|arabic-normalized]
                                         [--threshold <0-1>] [--name <name>]

  init turns [{ "id", "prompt", "output" }] baseline runs into a snapshot
  JSON on stdout; redirect it to a file and commit it.

Options:
  --repeat <file>      add another candidate run (repeatable): score every
                       run, report mean/min/max score and which assertions
                       are flaky (pass some runs, fail others)
  --max-flaky <n>      with --repeat, fail when more than n assertions are
                       flaky, even if the mean score passes
  --json               print the full result as JSON
  --markdown           print a Markdown report (for PR comments)
  --format <fmt>       text (default) | json | markdown
  --threshold <0-1>    fail when the weighted score is below this
                       (default: snapshot threshold, else 1)
  --help               this text

Candidate JSON may be { "caseId": "output" }, [{ "id", "output" }],
or { "outputs": … } wrapping either.

Exit codes: 0 score >= threshold · 1 below threshold · 2 usage/file/parse error`;

function fail(msg) { console.error(msg); process.exit(2); }
function readJson(path, label) {
  let raw;
  try { raw = readFileSync(path, 'utf8'); }
  catch (e) { fail(`Cannot read ${label} ${path}: ${e.message}`); }
  try { return JSON.parse(raw); }
  catch (e) { fail(`${label} ${path} is not valid JSON: ${e.message}`); }
}

const args = process.argv.slice(2);
if (args[0] === '--help' || args[0] === '-h') { console.log(HELP); process.exit(0); }

if (args[0] === 'init') {
  let file = null;
  const opts = {};
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '--type') { opts.assertionType = args[++i]; if (!opts.assertionType) fail('--type needs a value'); }
    else if (a === '--name') { opts.name = args[++i]; if (!opts.name) fail('--name needs a value'); }
    else if (a === '--threshold') {
      opts.threshold = Number(args[++i]);
      if (!(opts.threshold >= 0 && opts.threshold <= 1)) fail('--threshold needs a number between 0 and 1');
    }
    else if (a.startsWith('--')) fail(`Unknown option: ${a}\n\n${HELP}`);
    else if (!file) file = a;
    else fail(`Unexpected argument: ${a}`);
  }
  if (!file) fail(HELP);
  try {
    console.log(JSON.stringify(createSnapshot(readJson(file, 'baseline'), opts), null, 2));
  } catch (e) { fail(e.message); }
  process.exit(0);
}

const positional = [];
let format = 'text', threshold, outputText, outputFile, maxFlaky;
const repeatFiles = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--help' || a === '-h') { console.log(HELP); process.exit(0); }
  else if (a === '--json') format = 'json';
  else if (a === '--markdown') format = 'markdown';
  else if (a === '--format') {
    format = args[++i];
    if (!['text', 'json', 'markdown'].includes(format)) fail('--format must be text, json, or markdown');
  }
  else if (a === '--threshold') {
    threshold = Number(args[++i]);
    if (!(threshold >= 0 && threshold <= 1)) fail('--threshold needs a number between 0 and 1');
  }
  else if (a === '--repeat') { const f = args[++i]; if (!f) fail('--repeat needs a candidate file'); repeatFiles.push(f); }
  else if (a === '--max-flaky') {
    maxFlaky = Number(args[++i]);
    if (!(Number.isInteger(maxFlaky) && maxFlaky >= 0)) fail('--max-flaky needs a non-negative integer');
  }
  else if (a === '--output') { outputText = args[++i]; if (outputText === undefined) fail('--output needs a value'); }
  else if (a === '--output-file') { outputFile = args[++i]; if (!outputFile) fail('--output-file needs a value'); }
  else if (a.startsWith('--')) fail(`Unknown option: ${a}\n\n${HELP}`);
  else positional.push(a);
}

if (positional.length < 1 || positional.length > 2) fail(HELP);
const snapshot = readJson(positional[0], 'snapshot');

let candidates;
if (outputText !== undefined) candidates = outputText;
else if (outputFile) {
  try { candidates = readFileSync(outputFile, 'utf8'); }
  catch (e) { fail(`Cannot read output file ${outputFile}: ${e.message}`); }
} else if (positional[1]) candidates = readJson(positional[1], 'candidate');
else if (!process.stdin.isTTY) {
  const raw = readFileSync(0, 'utf8');
  try { candidates = JSON.parse(raw); }
  catch { candidates = raw; } // plain text for a one-case snapshot
} else fail(HELP);

let result;
try {
  if (repeatFiles.length) {
    if (!positional[1] || outputText !== undefined || outputFile) {
      fail('--repeat needs a candidate file as the first run: prompt-regression <snapshot.json> <candidate.json> --repeat <candidate.json>');
    }
    const runs = [candidates, ...repeatFiles.map((f) => readJson(f, 'candidate'))];
    result = compareRepeated(snapshot, runs, {
      ...(threshold === undefined ? {} : { threshold }),
      ...(maxFlaky === undefined ? {} : { maxFlakyAssertions: maxFlaky }),
    });
  } else {
    if (maxFlaky !== undefined) fail('--max-flaky only applies with --repeat');
    result = compareOutputs(snapshot, candidates, threshold === undefined ? {} : { threshold });
  }
} catch (e) { fail(e.message); }

console.log(format === 'json' ? JSON.stringify(result, null, 2)
  : format === 'markdown' ? (repeatFiles.length ? formatRepeatMarkdown(result) : formatMarkdown(result))
  : repeatFiles.length ? formatRepeatReport(result)
  : formatReport(result));
process.exit(result.ok ? 0 : 1);
