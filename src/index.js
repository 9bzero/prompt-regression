// prompt-regression — local, zero-dependency regression checks for LLM
// prompts. You snapshot a prompt plus the assertions its output must keep
// satisfying; later, candidate outputs (from a new model, a tweaked prompt,
// a different temperature) are scored against those assertions. It never
// calls a model and never touches the network: you bring the outputs, it
// tells you what broke. It is not a semantic judge — an assertion either
// matches deterministically or it does not.

export const ASSERTION_TYPES = ['exact', 'contains', 'not-contains', 'contains-all', 'contains-any', 'starts-with', 'ends-with', 'not-regex', 'regex', 'json-path', 'number-close', 'arabic-normalized'];

const TYPE_ALIASES = {
  equals: 'exact',
  equal: 'exact',
  includes: 'contains',
  substring: 'contains',
  'not-contains': 'not-contains',
  excludes: 'not-contains',
  regexp: 'regex',
  'not-pattern': 'not-regex',
  containsall: 'contains-all',
  containsany: 'contains-any',
  startswith: 'starts-with',
  endswith: 'ends-with',
  numeric: 'number-close',
  'close-to': 'number-close',
  pattern: 'regex',
  jsonpath: 'json-path',
  'json_path': 'json-path',
  arabic: 'arabic-normalized',
  'arabic-normalised': 'arabic-normalized',
  normalized: 'arabic-normalized',
  'normalized-contains': 'arabic-normalized',
};

function canonicalType(type) {
  const t = String(type ?? '').trim().toLowerCase();
  return TYPE_ALIASES[t] ?? t;
}

const round4 = (n) => Math.round(n * 10000) / 10000;
const preview = (v, max = 120) => {
  const s = JSON.stringify(v);
  if (s === undefined) return String(v);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/**
 * Lossy Arabic normalization for comparison only (never for display):
 * strips harakat/tanwin and tatweel, unifies alef forms (إ أ آ ٱ → ا),
 * ى → ي, ة → ه, ؤ → و, ئ → ي, converts Arabic-Indic digits (٠١٢… and
 * ۰۱۲…) to Western digits, drops punctuation, lowercases Latin, and
 * collapses whitespace. Two strings that differ only in vocalisation or
 * hamza seating compare equal; ة/ه and ى/ي distinctions are erased too,
 * so do not use this where those distinctions carry meaning.
 */
export function normalizeArabic(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // harakat, superscript alef, tatweel
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627') // آ أ إ ٱ → ا
    .replace(/\u0649/g, '\u064A') // ى → ي
    .replace(/\u0629/g, '\u0647') // ة → ه
    .replace(/\u0624/g, '\u0648') // ؤ → و
    .replace(/\u0626/g, '\u064A') // ئ → ي
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolve a small, safe subset of JSONPath: `$`, `.key`, `['key']`,
 * `["key"]`, and `[index]`. No wildcards, filters, or recursion — those
 * are rejected so a snapshot can never smuggle in a query language.
 * Returns { found, value }.
 */
export function getJsonPath(root, path) {
  const p = String(path ?? '').trim();
  if (!p) throw new TypeError('json-path assertion needs a path, e.g. "$.user.name"');
  const tokens = [];
  let rest = p.startsWith('$') ? p.slice(1) : p;
  if (rest && !rest.startsWith('.') && !rest.startsWith('[')) rest = `.${rest}`;
  while (rest) {
    let m = rest.match(/^\.([A-Za-z_$][\w$-]*)/);
    if (m) { tokens.push(m[1]); rest = rest.slice(m[0].length); continue; }
    m = rest.match(/^\[(\d+)\]/);
    if (m) { tokens.push(Number(m[1])); rest = rest.slice(m[0].length); continue; }
    m = rest.match(/^\[(?:'([^']*)'|"([^"]*)")\]/);
    if (m) { tokens.push(m[1] ?? m[2]); rest = rest.slice(m[0].length); continue; }
    throw new TypeError(`Unsupported json-path "${path}": use $.key, $.items[0], or $['key'] (no wildcards or filters)`);
  }
  let value = root;
  for (const token of tokens) {
    if (value === null || typeof value !== 'object' ||
        !Object.prototype.hasOwnProperty.call(value, token)) {
      return { found: false, value: undefined };
    }
    value = value[token];
  }
  return { found: true, value };
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (typeof a === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

function fold(s, assertion) {
  let out = String(s ?? '');
  if (assertion.trim !== false) out = out.trim();
  if (assertion.caseSensitive === false) out = out.toLowerCase();
  return out;
}

/**
 * Evaluate one assertion against one candidate output (a string; objects
 * are JSON-stringified for text assertions and used as-is for json-path).
 * Returns { type, pass, weight, message, expected?, actual? }.
 * Throws TypeError for a malformed assertion (unknown type, bad regex…).
 */
export function evaluateAssertion(assertion, output) {
  if (!assertion || typeof assertion !== 'object') throw new TypeError('Assertion must be an object');
  const type = canonicalType(assertion.type);
  if (!ASSERTION_TYPES.includes(type)) {
    throw new TypeError(`Unknown assertion type "${assertion.type}". Supported: ${ASSERTION_TYPES.join(', ')}`);
  }
  const weight = assertion.weight ?? 1;
  if (!Number.isFinite(weight) || weight <= 0) throw new TypeError(`Assertion weight must be a positive number, got ${assertion.weight}`);
  const text = typeof output === 'string' ? output : JSON.stringify(output ?? '');
  const base = { type, weight };
  if (assertion.id !== undefined) base.id = assertion.id;
  const done = (pass, message, extra = {}) => ({ ...base, pass, message, ...extra });

  if (type === 'exact') {
    const expected = fold(assertion.value, assertion);
    const actual = fold(text, assertion);
    return done(actual === expected,
      actual === expected ? 'Output matches exactly.' : `Expected exactly ${preview(expected)}, got ${preview(actual)}.`,
      { expected: assertion.value, actual: text });
  }
  if (type === 'contains' || type === 'not-contains') {
    const needle = fold(assertion.value, assertion);
    if (!needle) throw new TypeError(`${type} assertion needs a non-empty value`);
    const found = fold(text, assertion).includes(needle);
    const pass = type === 'contains' ? found : !found;
    return done(pass,
      pass
        ? (type === 'contains' ? `Output contains ${preview(needle)}.` : `Output does not contain ${preview(needle)}.`)
        : (type === 'contains' ? `Output does not contain ${preview(needle)}.` : `Output must not contain ${preview(needle)}, but it does.`),
      { expected: assertion.value });
  }
  if (type === 'contains-all' || type === 'contains-any') {
    if (!Array.isArray(assertion.value) || assertion.value.length === 0) {
      throw new TypeError(`${type} assertion needs a non-empty array value`);
    }
    const haystack = fold(text, assertion);
    const needles = assertion.value.map((v) => fold(v, assertion));
    if (needles.some((n) => !n)) throw new TypeError(`${type} values must be non-empty`);
    const missing = needles.filter((n) => !haystack.includes(n));
    const pass = type === 'contains-all' ? missing.length === 0 : missing.length < needles.length;
    return done(pass,
      pass
        ? `Output contains ${type === 'contains-all' ? 'all' : 'at least one'} of ${preview(needles)}.`
        : `Output is missing ${preview(missing)} (needed ${type === 'contains-all' ? 'all' : 'at least one'} of ${preview(needles)}).`,
      { expected: assertion.value, ...(missing.length ? { missing } : {}) });
  }
  if (type === 'starts-with' || type === 'ends-with') {
    const needle = fold(assertion.value, assertion);
    if (!needle) throw new TypeError(`${type} assertion needs a non-empty value`);
    const haystack = fold(text, assertion);
    const pass = type === 'starts-with' ? haystack.startsWith(needle) : haystack.endsWith(needle);
    return done(pass,
      pass ? `Output ${type === 'starts-with' ? 'starts' : 'ends'} with ${preview(needle)}.`
           : `Output does not ${type === 'starts-with' ? 'start' : 'end'} with ${preview(needle)}.`,
      { expected: assertion.value });
  }
  if (type === 'number-close') {
    const expected = Number(assertion.value);
    if (!Number.isFinite(expected)) throw new TypeError('number-close assertion needs a numeric value');
    const tolerance = assertion.tolerance ?? 0;
    if (!Number.isFinite(tolerance) || tolerance < 0) throw new TypeError('number-close tolerance must be a non-negative number');
    // First number in the output, Western or Arabic-Indic digits, optional
    // sign, thousands separators, and decimal point/comma.
    const normalized = text.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
    const m = normalized.match(/-?\d[\d,\u066C]*(?:[.\u066B]\d+)?/);
    if (!m) return done(false, `Output contains no number; expected ${expected} ± ${tolerance}.`, { expected });
    const actual = Number(m[0].replace(/[,\u066C]/g, '').replace('\u066B', '.'));
    const pass = Math.abs(actual - expected) <= tolerance;
    return done(pass,
      pass ? `Output number ${actual} is within ${tolerance} of ${expected}.`
           : `Output number ${actual} is not within ${tolerance} of ${expected}.`,
      { expected, actual });
  }
  if (type === 'regex' || type === 'not-regex') {
    let re;
    try { re = new RegExp(String(assertion.value ?? ''), assertion.flags ?? ''); }
    catch (e) { throw new TypeError(`Invalid regex in assertion: ${e.message}`); }
    const matched = re.test(text);
    const pass = type === 'regex' ? matched : !matched;
    return done(pass,
      pass
        ? (type === 'regex' ? `Output matches /${re.source}/${re.flags}.` : `Output does not match forbidden /${re.source}/${re.flags}.`)
        : (type === 'regex' ? `Output does not match /${re.source}/${re.flags}.` : `Output matches forbidden /${re.source}/${re.flags}.`),
      { expected: `/${re.source}/${re.flags}` });
  }
  if (type === 'json-path') {
    let root = output;
    if (typeof output === 'string') {
      try { root = JSON.parse(output); }
      catch { return done(false, `Output is not valid JSON, so path ${assertion.path} cannot be checked.`, { expected: assertion.value }); }
    }
    const { found, value } = getJsonPath(root, assertion.path);
    if (!found) return done(false, `Path ${assertion.path} is missing from the JSON output.`, { expected: assertion.value });
    if (!('value' in assertion)) return done(true, `Path ${assertion.path} exists (${preview(value)}).`, { actual: value });
    const pass = deepEqual(value, assertion.value);
    return done(pass,
      pass ? `Path ${assertion.path} is ${preview(value)}.` : `Path ${assertion.path} is ${preview(value)}, expected ${preview(assertion.value)}.`,
      { expected: assertion.value, actual: value });
  }
  // arabic-normalized
  const mode = assertion.mode ?? 'contains';
  if (mode !== 'contains' && mode !== 'exact') throw new TypeError(`arabic-normalized mode must be "contains" or "exact", got "${mode}"`);
  const needle = normalizeArabic(assertion.value);
  if (!needle) throw new TypeError('arabic-normalized assertion needs a non-empty value');
  const haystack = normalizeArabic(text);
  const pass = mode === 'exact' ? haystack === needle : haystack.includes(needle);
  return done(pass,
    pass
      ? `Arabic-normalized output ${mode === 'exact' ? 'equals' : 'contains'} ${preview(needle)}.`
      : `Arabic-normalized output does not ${mode === 'exact' ? 'equal' : 'contain'} ${preview(needle)} (normalized output: ${preview(haystack)}).`,
    { expected: assertion.value });
}

/**
 * Line-level diff summary between an expected and a candidate text:
 * added/removed/unchanged lines (LCS-based, capped for very large inputs),
 * word counts, and a 0–1 similarity (Dice coefficient over word multisets).
 */
export function diffSummary(expected, actual) {
  const a = String(expected ?? '').split('\n');
  const b = String(actual ?? '').split('\n');
  let unchanged = 0;
  if (a.length * b.length <= 250000) {
    // LCS length via dynamic programming on lines.
    let prev = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
      const cur = new Array(b.length + 1).fill(0);
      for (let j = 1; j <= b.length; j++) {
        cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
      }
      prev = cur;
    }
    unchanged = prev[b.length];
  } else {
    // Fallback for huge outputs: multiset intersection of lines.
    const counts = new Map();
    for (const line of a) counts.set(line, (counts.get(line) ?? 0) + 1);
    for (const line of b) {
      const n = counts.get(line) ?? 0;
      if (n > 0) { unchanged++; counts.set(line, n - 1); }
    }
  }
  const words = (s) => String(s ?? '').trim().split(/\s+/).filter(Boolean);
  const wa = words(expected), wb = words(actual);
  const bag = new Map();
  for (const w of wa) bag.set(w, (bag.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of wb) {
    const n = bag.get(w) ?? 0;
    if (n > 0) { shared++; bag.set(w, n - 1); }
  }
  const similarity = wa.length + wb.length === 0 ? 1 : round4((2 * shared) / (wa.length + wb.length));
  const removedLines = a.filter((line) => !b.includes(line)).slice(0, 5);
  const addedLines = b.filter((line) => !a.includes(line)).slice(0, 5);
  return {
    expectedLines: a.length,
    actualLines: b.length,
    unchangedLines: unchanged,
    removedLineCount: a.length - unchanged,
    addedLineCount: b.length - unchanged,
    removedLines,
    addedLines,
    expectedWords: wa.length,
    actualWords: wb.length,
    similarity,
  };
}

/**
 * Build a snapshot from baseline runs: [{ id, prompt, output }] becomes
 * cases whose assertion pins that output (exact by default; pass
 * assertionType: 'arabic-normalized' | 'contains' for looser pins).
 * The baseline output is also kept as `expected` for diff summaries.
 */
export function createSnapshot(baseline, options = {}) {
  const type = canonicalType(options.assertionType ?? 'exact');
  if (!['exact', 'contains', 'arabic-normalized'].includes(type)) {
    throw new TypeError('createSnapshot assertionType must be "exact", "contains", or "arabic-normalized"');
  }
  const list = Array.isArray(baseline) ? baseline : baseline?.cases;
  if (!Array.isArray(list) || list.length === 0) throw new TypeError('createSnapshot needs a non-empty array of { id, prompt, output }');
  const snapshot = {
    version: 1,
    ...(options.name ? { name: options.name } : {}),
    ...(options.threshold !== undefined ? { threshold: options.threshold } : {}),
    cases: list.map((entry, i) => {
      const output = entry?.output ?? entry?.expected;
      if (output === undefined) throw new TypeError(`Baseline entry ${i} has no output to snapshot`);
      return {
        id: entry.id ?? `case-${i + 1}`,
        prompt: entry.prompt ?? '',
        expected: typeof output === 'string' ? output : JSON.stringify(output),
        assertions: [{ type, value: typeof output === 'string' ? output : JSON.stringify(output) }],
      };
    }),
  };
  const { ok, errors } = validateSnapshot(snapshot);
  if (!ok) throw new TypeError(`Invalid snapshot: ${errors.join('; ')}`);
  return snapshot;
}

/** Structural validation. Returns { ok, errors } — never throws. */
export function validateSnapshot(snapshot) {
  const errors = [];
  const cases = Array.isArray(snapshot) ? snapshot : snapshot?.cases;
  if (!Array.isArray(cases) || cases.length === 0) {
    return { ok: false, errors: ['Snapshot needs a non-empty "cases" array'] };
  }
  if (snapshot && !Array.isArray(snapshot) && snapshot.threshold !== undefined &&
      !(Number.isFinite(snapshot.threshold) && snapshot.threshold >= 0 && snapshot.threshold <= 1)) {
    errors.push(`Snapshot threshold must be between 0 and 1, got ${snapshot.threshold}`);
  }
  const seen = new Set();
  cases.forEach((c, i) => {
    const where = `cases[${i}]`;
    if (!c || typeof c !== 'object') { errors.push(`${where} must be an object`); return; }
    if (!c.id || typeof c.id !== 'string') errors.push(`${where} needs a string "id"`);
    else if (seen.has(c.id)) errors.push(`Duplicate case id "${c.id}"`);
    else seen.add(c.id);
    if (c.prompt !== undefined && typeof c.prompt !== 'string') errors.push(`${where}.prompt must be a string`);
    if (!Array.isArray(c.assertions) || c.assertions.length === 0) {
      errors.push(`${where} (${c.id ?? '?'}) needs a non-empty "assertions" array`);
      return;
    }
    c.assertions.forEach((a, j) => {
      try {
        // Dry-run against an empty output surfaces malformed assertions;
        // pass/fail itself is irrelevant here.
        evaluateAssertion(a, '');
      } catch (e) {
        errors.push(`${where}.assertions[${j}]: ${e.message}`);
      }
    });
  });
  return { ok: errors.length === 0, errors };
}

function normalizeCandidates(candidates, cases) {
  const map = new Map();
  const put = (id, output) => {
    if (id !== undefined && output !== undefined) {
      map.set(String(id), (output && typeof output === 'object' && !Array.isArray(output) && ('output' in output || 'text' in output))
        ? (output.output ?? output.text)
        : output);
    }
  };
  if (typeof candidates === 'string') {
    if (cases.length !== 1) throw new TypeError('A single string candidate only works for a one-case snapshot; pass a map or array keyed by case id');
    put(cases[0].id, candidates);
  } else if (Array.isArray(candidates)) {
    candidates.forEach((entry, i) => {
      if (typeof entry === 'string') put(cases[i]?.id, entry);
      else put(entry?.id ?? cases[i]?.id, entry);
    });
  } else if (candidates && typeof candidates === 'object') {
    const inner = candidates.outputs ?? candidates.results ?? candidates.candidates;
    if (inner !== undefined) return normalizeCandidates(inner, cases);
    for (const [id, output] of Object.entries(candidates)) put(id, output);
  } else {
    throw new TypeError('Candidates must be a string, an array, or an object keyed by case id');
  }
  return map;
}

/**
 * Score candidate outputs against a snapshot.
 * Candidates may be: a map { caseId: output }, an array of
 * { id, output } (or bare strings in case order), { outputs: … } /
 * { results: … } wrapping either, or a single string for a one-case
 * snapshot. Options: { threshold } (0–1, default snapshot.threshold ?? 1).
 * Returns { ok, score, threshold, summary, cases } where score is the
 * weight-averaged assertion pass rate and ok means score >= threshold.
 */
export function compareOutputs(snapshot, candidates, options = {}) {
  const { ok: valid, errors } = validateSnapshot(snapshot);
  if (!valid) throw new TypeError(`Invalid snapshot: ${errors.join('; ')}`);
  const cases = Array.isArray(snapshot) ? snapshot : snapshot.cases;
  const threshold = options.threshold ?? (Array.isArray(snapshot) ? undefined : snapshot.threshold) ?? 1;
  if (!(Number.isFinite(threshold) && threshold >= 0 && threshold <= 1)) {
    throw new TypeError(`Threshold must be between 0 and 1, got ${threshold}`);
  }
  const byId = normalizeCandidates(candidates, cases);
  const caseIds = new Set(cases.map((c) => c.id));

  let totalWeight = 0, passedWeight = 0, passedAssertions = 0, totalAssertions = 0;
  const missingCandidates = [];
  const caseResults = cases.map((c) => {
    const has = byId.has(c.id);
    if (!has) missingCandidates.push(c.id);
    const output = has ? byId.get(c.id) : undefined;
    const assertions = c.assertions.map((a) => has
      ? evaluateAssertion(a, output)
      : { type: canonicalType(a.type), weight: a.weight ?? 1, pass: false, message: `No candidate output for case "${c.id}".` });
    const weight = assertions.reduce((s, a) => s + a.weight, 0);
    const passedW = assertions.filter((a) => a.pass).reduce((s, a) => s + a.weight, 0);
    totalWeight += weight; passedWeight += passedW;
    totalAssertions += assertions.length;
    passedAssertions += assertions.filter((a) => a.pass).length;
    const result = {
      id: c.id,
      ...(c.prompt !== undefined ? { prompt: c.prompt } : {}),
      ok: assertions.every((a) => a.pass),
      score: weight ? round4(passedW / weight) : 0,
      passed: assertions.filter((a) => a.pass).length,
      failed: assertions.filter((a) => !a.pass).length,
      total: assertions.length,
      assertions,
    };
    const expectedText = typeof c.expected === 'string'
      ? c.expected
      : c.assertions.find((a) => canonicalType(a.type) === 'exact' && typeof a.value === 'string')?.value;
    if (has && expectedText !== undefined) {
      result.diff = diffSummary(expectedText, typeof output === 'string' ? output : JSON.stringify(output));
    }
    return result;
  });

  const score = totalWeight ? round4(passedWeight / totalWeight) : 0;
  return {
    ok: score >= threshold,
    score,
    threshold,
    summary: {
      cases: cases.length,
      passedCases: caseResults.filter((c) => c.ok).length,
      failedCases: caseResults.filter((c) => !c.ok).length,
      assertions: totalAssertions,
      passedAssertions,
      failedAssertions: totalAssertions - passedAssertions,
      missingCandidates,
      extraCandidates: [...byId.keys()].filter((id) => !caseIds.has(id)),
    },
    cases: caseResults,
  };
}

/** Alias that reads better in test suites. */
export const runRegression = compareOutputs;

/**
 * Score the same snapshot over several candidate runs — the shape you get
 * when a non-deterministic model is sampled repeatedly (temperature > 0,
 * retries, a canary fleet) and a single run would hide instability.
 * `runs` is a non-empty array whose entries each take any candidate shape
 * compareOutputs accepts. Options: { threshold, maxFlakyAssertions }.
 *
 * Every assertion is classified across runs as "stable-pass" (passed
 * every run), "stable-fail" (passed none), or "flaky" (passed some).
 * The result is ok when the mean score reaches the threshold and, when
 * maxFlakyAssertions is given, the flaky count stays within it — so a
 * suite can pass on average yet still fail CI for being unstable.
 * A case missing from a run counts as failing that run, as in
 * compareOutputs. Returns { ok, score/meanScore, minScore, maxScore,
 * scoreStdDev, threshold, maxFlakyAssertions, summary, runs, cases }.
 */
export function compareRepeated(snapshot, runs, options = {}) {
  if (!Array.isArray(runs) || runs.length === 0) {
    throw new TypeError('compareRepeated needs a non-empty array of candidate runs');
  }
  const maxFlaky = options.maxFlakyAssertions;
  if (maxFlaky !== undefined && !(Number.isInteger(maxFlaky) && maxFlaky >= 0)) {
    throw new TypeError(`maxFlakyAssertions must be a non-negative integer, got ${maxFlaky}`);
  }
  const results = runs.map((run) =>
    compareOutputs(snapshot, run, options.threshold === undefined ? {} : { threshold: options.threshold }));
  const threshold = results[0].threshold;
  // Recompute exact scores from assertion weights so means are not skewed
  // by the per-run rounding compareOutputs applies for display.
  const exactScore = (cases) => {
    let total = 0, passed = 0;
    for (const c of cases) for (const a of c.assertions) {
      total += a.weight;
      if (a.pass) passed += a.weight;
    }
    return total ? passed / total : 0;
  };
  const scores = results.map((r) => exactScore(r.cases));
  const meanScore = round4(scores.reduce((s, n) => s + n, 0) / scores.length);
  const scoreStdDev = round4(Math.sqrt(
    scores.reduce((s, n) => s + (n - meanScore) ** 2, 0) / scores.length));

  const cases = results[0].cases.map((first, caseIndex) => {
    const perRun = results.map((r) => r.cases[caseIndex]);
    const assertions = first.assertions.map((a, assertionIndex) => {
      const passes = perRun.filter((c) => c.assertions[assertionIndex].pass).length;
      return {
        index: assertionIndex,
        ...(a.id !== undefined ? { id: a.id } : {}),
        type: a.type,
        weight: a.weight,
        runs: runs.length,
        passes,
        failures: runs.length - passes,
        passRate: round4(passes / runs.length),
        status: passes === runs.length ? 'stable-pass' : passes === 0 ? 'stable-fail' : 'flaky',
      };
    });
    const caseScores = perRun.map((c) => exactScore([c]));
    const passedRuns = perRun.filter((c) => c.ok).length;
    return {
      id: first.id,
      ...(first.prompt !== undefined ? { prompt: first.prompt } : {}),
      runs: runs.length,
      passedRuns,
      passRate: round4(passedRuns / runs.length),
      meanScore: round4(caseScores.reduce((s, n) => s + n, 0) / caseScores.length),
      minScore: round4(Math.min(...caseScores)),
      maxScore: round4(Math.max(...caseScores)),
      flaky: assertions.some((a) => a.status === 'flaky'),
      flakyAssertions: assertions.filter((a) => a.status === 'flaky').length,
      assertions,
    };
  });

  const allAssertions = cases.flatMap((c) => c.assertions);
  const flakyAssertions = allAssertions.filter((a) => a.status === 'flaky').length;
  const union = (pick) => [...new Set(results.flatMap((r) => pick(r.summary)))];
  return {
    ok: meanScore >= threshold && (maxFlaky === undefined || flakyAssertions <= maxFlaky),
    score: meanScore,
    meanScore,
    minScore: round4(Math.min(...scores)),
    maxScore: round4(Math.max(...scores)),
    scoreStdDev,
    threshold,
    maxFlakyAssertions: maxFlaky ?? null,
    summary: {
      runs: runs.length,
      cases: cases.length,
      assertions: allAssertions.length,
      stablePassAssertions: allAssertions.filter((a) => a.status === 'stable-pass').length,
      stableFailAssertions: allAssertions.filter((a) => a.status === 'stable-fail').length,
      flakyAssertions,
      flakyCases: cases.filter((c) => c.flaky).length,
      missingCandidates: union((s) => s.missingCandidates),
      extraCandidates: union((s) => s.extraCandidates),
    },
    runs: results.map((r, i) => ({
      run: i + 1,
      ok: r.ok,
      score: r.score,
      passedCases: r.summary.passedCases,
      failedCases: r.summary.failedCases,
      passedAssertions: r.summary.passedAssertions,
      failedAssertions: r.summary.failedAssertions,
    })),
    cases,
  };
}

export function formatReport(result) {
  const lines = [];
  for (const c of result.cases) {
    lines.push(`${c.ok ? '✓' : '✗'} ${c.id} — score ${c.score} (${c.passed}/${c.total} assertions)`);
    for (const a of c.assertions) {
      if (!a.pass) lines.push(`    ✗ [${a.type}] ${a.message}`);
    }
    if (!c.ok && c.diff && c.diff.similarity < 1) {
      lines.push(`    diff: ${c.diff.addedLineCount} line(s) added, ${c.diff.removedLineCount} removed, similarity ${c.diff.similarity}`);
    }
  }
  const s = result.summary;
  lines.push(`${result.ok ? 'PASS' : 'FAIL'} — score ${result.score} vs threshold ${result.threshold}; ${s.passedCases}/${s.cases} cases, ${s.passedAssertions}/${s.assertions} assertions passed.`);
  if (s.missingCandidates.length) lines.push(`Missing candidate outputs: ${s.missingCandidates.join(', ')}`);
  if (s.extraCandidates.length) lines.push(`Extra candidate outputs (ignored): ${s.extraCandidates.join(', ')}`);
  return lines.join('\n');
}

export function formatMarkdown(result) {
  const s = result.summary;
  const lines = [
    `## Prompt regression: ${result.ok ? '✅ PASS' : '❌ FAIL'}`,
    '',
    `Score **${result.score}** (threshold ${result.threshold}) · ${s.passedCases}/${s.cases} cases · ${s.passedAssertions}/${s.assertions} assertions`,
    '',
    '| Case | Result | Score | Assertions |',
    '|---|---|---|---|',
    ...result.cases.map((c) => `| ${c.id} | ${c.ok ? '✅' : '❌'} | ${c.score} | ${c.passed}/${c.total} |`),
  ];
  const failures = result.cases.flatMap((c) =>
    c.assertions.filter((a) => !a.pass).map((a) => `- **${c.id}** [${a.type}] ${a.message}`));
  if (failures.length) lines.push('', '### Failures', '', ...failures);
  const diffs = result.cases.filter((c) => !c.ok && c.diff && c.diff.similarity < 1);
  if (diffs.length) {
    lines.push('', '### Diff summary', '');
    for (const c of diffs) {
      lines.push(`- **${c.id}**: +${c.diff.addedLineCount}/−${c.diff.removedLineCount} lines, similarity ${c.diff.similarity}`);
    }
  }
  if (s.missingCandidates.length) lines.push('', `Missing candidate outputs: ${s.missingCandidates.join(', ')}`);
  if (s.extraCandidates.length) lines.push('', `Extra candidate outputs (ignored): ${s.extraCandidates.join(', ')}`);
  return lines.join('\n');
}

export function formatRepeatReport(result) {
  const lines = [];
  for (const c of result.cases) {
    const icon = c.flaky ? '~' : c.passRate === 1 ? '✓' : '✗';
    lines.push(`${icon} ${c.id} — mean score ${c.meanScore} (min ${c.minScore}, max ${c.maxScore}), passed ${c.passedRuns}/${c.runs} runs`);
    for (const a of c.assertions) {
      if (a.status === 'flaky') {
        lines.push(`    ~ [${a.type}] flaky: passed ${a.passes}/${a.runs} runs (pass rate ${a.passRate})`);
      } else if (a.status === 'stable-fail') {
        lines.push(`    ✗ [${a.type}] failed all ${a.runs} runs`);
      }
    }
  }
  const s = result.summary;
  lines.push(`${result.ok ? 'PASS' : 'FAIL'} — mean score ${result.meanScore} vs threshold ${result.threshold} over ${s.runs} runs (min ${result.minScore}, max ${result.maxScore}, stddev ${result.scoreStdDev}); ${s.flakyAssertions} flaky assertion(s) in ${s.flakyCases} case(s), ${s.stableFailAssertions} stable failure(s).`);
  if (result.maxFlakyAssertions !== null && s.flakyAssertions > result.maxFlakyAssertions) {
    lines.push(`Flaky assertions ${s.flakyAssertions} exceed the limit of ${result.maxFlakyAssertions}.`);
  }
  if (s.missingCandidates.length) lines.push(`Missing candidate outputs in at least one run: ${s.missingCandidates.join(', ')}`);
  if (s.extraCandidates.length) lines.push(`Extra candidate outputs (ignored): ${s.extraCandidates.join(', ')}`);
  return lines.join('\n');
}

export function formatRepeatMarkdown(result) {
  const s = result.summary;
  const lines = [
    `## Prompt regression (repeated runs): ${result.ok ? '✅ PASS' : '❌ FAIL'}`,
    '',
    `Mean score **${result.meanScore}** (threshold ${result.threshold}) over ${s.runs} runs · min ${result.minScore} · max ${result.maxScore} · stddev ${result.scoreStdDev} · ${s.flakyAssertions} flaky assertion(s)`,
    '',
    '| Case | Mean | Min | Max | Runs passed | Flaky assertions |',
    '|---|---|---|---|---|---|',
    ...result.cases.map((c) => `| ${c.id} | ${c.meanScore} | ${c.minScore} | ${c.maxScore} | ${c.passedRuns}/${c.runs} | ${c.flakyAssertions} |`),
  ];
  const flaky = result.cases.flatMap((c) =>
    c.assertions.filter((a) => a.status === 'flaky')
      .map((a) => `- **${c.id}** [${a.type}] passed ${a.passes}/${a.runs} runs (pass rate ${a.passRate})`));
  if (flaky.length) lines.push('', '### Flaky assertions', '', ...flaky);
  const stableFail = result.cases.flatMap((c) =>
    c.assertions.filter((a) => a.status === 'stable-fail')
      .map((a) => `- **${c.id}** [${a.type}] failed all ${a.runs} runs`));
  if (stableFail.length) lines.push('', '### Stable failures', '', ...stableFail);
  if (result.maxFlakyAssertions !== null && s.flakyAssertions > result.maxFlakyAssertions) {
    lines.push('', `Flaky assertions ${s.flakyAssertions} exceed the limit of ${result.maxFlakyAssertions}.`);
  }
  if (s.missingCandidates.length) lines.push('', `Missing candidate outputs in at least one run: ${s.missingCandidates.join(', ')}`);
  if (s.extraCandidates.length) lines.push('', `Extra candidate outputs (ignored): ${s.extraCandidates.join(', ')}`);
  return lines.join('\n');
}
