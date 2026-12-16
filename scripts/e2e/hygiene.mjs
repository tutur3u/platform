#!/usr/bin/env node
// E2E hygiene guard.
//
// 1. Quarantine is time-boxed: every `@quarantine` title in an E2E spec has a
//    registry entry in scripts/e2e/quarantine.json with an owner, a GH backlog
//    task and an expiry at most seven days after it was added. The CLI (run
//    by the E2E lanes) fails on expired entries, so a quarantine is either
//    fixed or renewed with fresh evidence. The root script suite checks the
//    registry shape only and never reads the clock, so a date never blocks
//    unrelated pushes.
// 2. Sleeps are not synchronisation: fixed waits (`waitForTimeout`, timers)
//    and `networkidle` waits are counted per file against the
//    shrink-only baseline in scripts/e2e/sync-baseline.json. A count above
//    the baseline fails; a count below it fails until the baseline is lowered.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_QUARANTINE_DAYS = 7;
export const QUARANTINE_TAG = '@quarantine';
const DAY_MS = 24 * 60 * 60 * 1000;
const TASK_PATTERN = /^GH-\d+$/;
// Playwright's --grep-invert matches the tag anywhere in a title or in a
// `tag` option, so every occurrence counts, comments included.
// No word boundary: `--grep-invert` is a substring match, so `@quarantined`
// is excluded too.
const TAG_ANYWHERE = /@quarantine/g;

// The registered title as a whole string literal, optionally followed by
// tags: `'title'`, `'title @quarantine'` or `'title @quarantine @slow'`.
function titlePattern(title) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`['"\`]${escaped}(?:\\s+@[\\w-]+)*['"\`]`);
}
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SPEC_EXTENSIONS = new Set(['.ts', '.mts', '.mjs', '.js']);
// Paused runtimes keep their specs as reference only.
const PAUSED_APPS = new Set(['backend', 'tanstack-web']);

export const SYNC_PATTERNS = {
  networkidle: /networkidle/g,
  // Every timer counts: promise sleeps in any spelling and timers/promises
  // imports. Legitimate timers stay in the baseline with a reason to keep.
  timer: /\bsetTimeout\s*\(|['"]node:timers\/promises['"]/g,
  waitForTimeout: /\bwaitForTimeout\s*\(/g,
};

// Playwright's single-argument time limit setters (`test.setTimeout(ms)`,
// `testInfo.setTimeout(ms)`, `info.setTimeout(ms)`) set a budget, not a
// sleep. A call with a second argument is a timer and still counts.
const TIME_LIMIT_SETTER =
  /\b(?:test|testInfo|info)\.setTimeout\s*\(\s*[\w.+\-*?: ]+\s*\)/g;

export function listE2EFiles(repoRoot) {
  const appsDir = path.join(repoRoot, 'apps');
  const files = [];
  for (const app of fs.readdirSync(appsDir).sort()) {
    if (PAUSED_APPS.has(app)) continue;
    const appDir = path.join(appsDir, app);
    if (!fs.statSync(appDir).isDirectory()) continue;
    for (const entry of fs.readdirSync(appDir).sort()) {
      if (!/^e2e(?:-|$)/.test(entry)) continue;
      const root = path.join(appDir, entry);
      if (fs.statSync(root).isDirectory()) walk(root, files);
    }
  }
  return files.map((file) =>
    path.relative(repoRoot, file).split(path.sep).join('/')
  );
}

function walk(directory, files) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (SPEC_EXTENSIONS.has(path.extname(entry.name))) files.push(full);
  }
}

function parseDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(time) ? null : time;
}

export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function checkQuarantine({
  enforceExpiry = true,
  entries,
  sources,
  today,
}) {
  const errors = [];
  const todayTime = parseDate(today);
  const byFile = new Map();

  if (!Array.isArray(entries)) {
    return ['quarantine registry must be a JSON array'];
  }

  entries.forEach((entry, index) => {
    const label = `quarantine[${index}] ${entry?.file ?? '?'} › ${entry?.title ?? '?'}`;
    for (const field of ['file', 'title', 'owner', 'reason']) {
      if (typeof entry?.[field] !== 'string' || entry[field].trim() === '') {
        errors.push(`${label}: missing ${field}`);
      }
    }
    if (!TASK_PATTERN.test(entry?.task ?? '')) {
      errors.push(`${label}: task must be a GH backlog id such as GH-1381`);
    }
    const added = parseDate(entry?.added);
    const expires = parseDate(entry?.expires);
    if (added === null) errors.push(`${label}: added must be YYYY-MM-DD`);
    if (expires === null) errors.push(`${label}: expires must be YYYY-MM-DD`);
    if (added !== null && expires !== null) {
      const days = (expires - added) / DAY_MS;
      if (days < 0 || days > MAX_QUARANTINE_DAYS) {
        errors.push(
          `${label}: expires must be within ${MAX_QUARANTINE_DAYS} days of added (got ${days})`
        );
      }
      if (enforceExpiry && added > todayTime) {
        errors.push(`${label}: added is in the future`);
      }
      if (enforceExpiry && expires < todayTime) {
        errors.push(
          `${label}: expired on ${entry.expires}; fix the test and remove the entry, or renew it with new evidence on ${entry.task}`
        );
      }
    }
    if (typeof entry?.file === 'string') {
      const list = byFile.get(entry.file) ?? [];
      list.push(entry);
      byFile.set(entry.file, list);
    }
  });

  for (const [file, source] of sources) {
    const tagged = (source.match(TAG_ANYWHERE) ?? []).length;
    const registered = byFile.get(file) ?? [];
    if (tagged !== registered.length) {
      errors.push(
        `${file}: ${tagged} ${QUARANTINE_TAG} tag(s) but ${registered.length} registry entr${registered.length === 1 ? 'y' : 'ies'} in scripts/e2e/quarantine.json`
      );
    }
    for (const entry of registered) {
      if (!titlePattern(entry.title).test(source)) {
        errors.push(
          `${file}: registry title "${entry.title}" is not a test title in the spec`
        );
      }
    }
  }
  for (const file of byFile.keys()) {
    if (!sources.has(file)) {
      errors.push(`${file}: quarantined file does not exist`);
    }
  }
  return errors;
}

export function countSyncPatterns(source) {
  const counts = {};
  for (const [name, pattern] of Object.entries(SYNC_PATTERNS)) {
    let count = (source.match(new RegExp(pattern.source, pattern.flags)) ?? [])
      .length;
    if (name === 'timer') {
      count -= (source.match(TIME_LIMIT_SETTER) ?? []).length;
    }
    if (count > 0) counts[name] = count;
  }
  return counts;
}

export function checkSyncBaseline({ baseline, sources }) {
  const errors = [];
  const seen = new Set();
  for (const [file, source] of sources) {
    const counts = countSyncPatterns(source);
    const allowed = baseline[file] ?? {};
    for (const name of new Set([
      ...Object.keys(counts),
      ...Object.keys(allowed),
    ])) {
      const actual = counts[name] ?? 0;
      const limit = allowed[name] ?? 0;
      if (actual > limit) {
        errors.push(
          `${file}: ${actual} ${name} wait(s), baseline ${limit}; wait for a visible state with a web-first assertion instead`
        );
      } else if (actual < limit) {
        errors.push(
          `${file}: ${actual} ${name} wait(s), baseline ${limit}; lower scripts/e2e/sync-baseline.json to ${actual}`
        );
      }
    }
    seen.add(file);
  }
  for (const file of Object.keys(baseline)) {
    if (!seen.has(file)) {
      errors.push(
        `${file}: listed in scripts/e2e/sync-baseline.json but not found; remove it`
      );
    }
  }
  return errors;
}

export function runHygiene({
  enforceExpiry = true,
  repoRoot,
  today = todayUtc(),
}) {
  const files = listE2EFiles(repoRoot);
  const sources = new Map(
    files.map((file) => [
      file,
      fs.readFileSync(path.join(repoRoot, file), 'utf8'),
    ])
  );
  const readJson = (relative) =>
    JSON.parse(fs.readFileSync(path.join(repoRoot, relative), 'utf8'));
  return [
    ...checkQuarantine({
      enforceExpiry,
      entries: readJson('scripts/e2e/quarantine.json'),
      sources,
      today,
    }),
    ...checkSyncBaseline({
      baseline: readJson('scripts/e2e/sync-baseline.json'),
      sources,
    }),
  ];
}

export function buildSyncBaseline(repoRoot) {
  const baseline = {};
  for (const file of listE2EFiles(repoRoot)) {
    const counts = countSyncPatterns(
      fs.readFileSync(path.join(repoRoot, file), 'utf8')
    );
    if (Object.keys(counts).length) baseline[file] = counts;
  }
  return baseline;
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
  );
  if (process.argv.includes('--print-baseline')) {
    process.stdout.write(
      `${JSON.stringify(buildSyncBaseline(repoRoot), null, 2)}\n`
    );
  } else {
    const errors = runHygiene({ repoRoot });
    for (const error of errors) console.error(error);
    if (errors.length) process.exit(1);
    console.log(
      'E2E hygiene: quarantine registry and sync baseline are clean.'
    );
  }
}
