#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const CONFIG_PATH = '.oxlintrc.shadcn.json';
export const BASELINE_PATH = 'scripts/ci/shadcn-lint.baseline.json';
export const SCAN_ROOTS = Object.freeze(['apps', 'packages']);

export const RULES = Object.freeze({
  'shadcn/no-restyle':
    'Use component variants or allowed layout/contract classes instead of restyling design-system components.',
  'shadcn/no-raw-colors':
    'Use declared theme tokens or var(--…) CSS custom properties instead of raw or undeclared color utilities.',
  'shadcn/no-arbitrary-values':
    'Use theme tokens or Tailwind scale values instead of hardcoded arbitrary values.',
  'shadcn/no-inline-styles':
    'Style through utility classes or CSS custom properties instead of inline style objects.',
  'shadcn/require-static-classes':
    'Pass statically analyzable class strings to design-system components.',
  'shadcn/no-unknown-classes':
    'Use valid Tailwind utilities or classes declared in the theme import graph.',
});

const MAX_BUFFER = 64 * 1024 * 1024;

function sortKeys(object) {
  return Object.fromEntries(
    Object.entries(object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  );
}

function toPosixRelative(filePath, root = ROOT) {
  const rel = isAbsolute(filePath) ? relative(root, filePath) : filePath;
  return rel.split(sep).join('/').replace(/^\.\//, '');
}

export function normalizeRuleCode(code) {
  if (typeof code !== 'string') return null;
  const oxlintMatch = /^shadcn\(([^)]+)\)$/.exec(code);
  if (oxlintMatch) return `shadcn/${oxlintMatch[1]}`;
  if (code.startsWith('shadcn/')) return code;
  return null;
}

export function parseOxlintOutput(stdout, root = ROOT) {
  const jsonStart = stdout.indexOf('{');
  if (jsonStart === -1) {
    throw new Error(
      `Oxlint produced no JSON output: ${stdout.trim().slice(0, 400)}`
    );
  }
  const parsed = JSON.parse(stdout.slice(jsonStart));
  const counts = {};
  const details = {};

  if (!Array.isArray(parsed.diagnostics)) {
    throw new Error('Oxlint output is missing diagnostics');
  }
  for (const diagnostic of parsed.diagnostics) {
    const rule = normalizeRuleCode(diagnostic.code);
    if (!Object.hasOwn(RULES, rule) || !diagnostic.filename) {
      throw new Error(`Unexpected Oxlint diagnostic: ${diagnostic.message}`);
    }
    const relPath = toPosixRelative(diagnostic.filename ?? '', root);
    if (!relPath) continue;
    counts[relPath] ??= {};
    counts[relPath][rule] = (counts[relPath][rule] ?? 0) + 1;
    details[relPath] ??= {};
    details[relPath][rule] ??= [];
    const span = diagnostic.labels?.[0]?.span;
    details[relPath][rule].push({
      line: span?.line ?? null,
      column: span?.column ?? null,
      message: diagnostic.message ?? '',
    });
  }

  const sortedCounts = sortKeys(
    Object.fromEntries(
      Object.entries(counts).map(([filePath, byRule]) => [
        filePath,
        sortKeys(byRule),
      ])
    )
  );
  return { counts: sortedCounts, details };
}

export function resolveOxlintBin(root = ROOT) {
  const localBin = join(
    root,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'oxlint.cmd' : 'oxlint'
  );
  if (existsSync(localBin)) return localBin;
  throw new Error(
    `Missing oxlint binary at ${localBin}. Run bun install before running shadcn-lint.`
  );
}

export function scan(
  root = ROOT,
  targets = SCAN_ROOTS,
  configPath = CONFIG_PATH
) {
  const bin = resolveOxlintBin(root);
  const resolvedConfig = isAbsolute(configPath)
    ? configPath
    : join(root, configPath);
  const result = spawnSync(
    bin,
    [
      '--config',
      resolvedConfig,
      '--format',
      'json',
      '--threads',
      '2',
      ...targets,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
    }
  );
  if (result.error) throw result.error;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(
      `oxlint exited with status ${result.status}: ${(stderr || stdout).trim().slice(0, 600)}`
    );
  }
  if (!stdout.includes('{')) {
    throw new Error(
      `oxlint failed to emit JSON output (status ${result.status}): ${(stderr || stdout).trim().slice(0, 600)}`
    );
  }
  return parseOxlintOutput(stdout, root);
}

export function compare(current, baseline) {
  const regressions = [];
  const shrinkable = [];
  for (const [filePath, byRule] of Object.entries(current)) {
    for (const [rule, count] of Object.entries(byRule)) {
      const allowed = baseline[filePath]?.[rule] ?? 0;
      if (count > allowed) {
        regressions.push({
          path: filePath,
          rule,
          count,
          allowed,
          hint: RULES[rule] ?? '',
        });
      }
    }
  }
  for (const [filePath, byRule] of Object.entries(baseline)) {
    for (const [rule, allowed] of Object.entries(byRule)) {
      const count = current[filePath]?.[rule] ?? 0;
      if (count < allowed) {
        shrinkable.push({ path: filePath, rule, count, allowed });
      }
    }
  }
  return { regressions, shrinkable };
}

// Lowers each baseline entry to its current count; never adds or raises one.
export function shrinkBaseline(current, baseline) {
  const next = {};
  for (const [filePath, byRule] of Object.entries(baseline)) {
    for (const [rule, allowed] of Object.entries(byRule)) {
      const count = Math.min(allowed, current[filePath]?.[rule] ?? 0);
      if (count > 0) (next[filePath] ??= {})[rule] = count;
    }
  }
  return sortKeys(
    Object.fromEntries(
      Object.entries(next).map(([filePath, byRule]) => [
        filePath,
        sortKeys(byRule),
      ])
    )
  );
}

export function totals(files) {
  const sums = {};
  for (const byRule of Object.values(files)) {
    for (const [rule, count] of Object.entries(byRule)) {
      sums[rule] = (sums[rule] ?? 0) + count;
    }
  }
  return sortKeys(sums);
}

export function validateBaseline(raw, { checkTotals = true } = {}) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !raw.files ||
    typeof raw.files !== 'object' ||
    Array.isArray(raw.files)
  ) {
    throw new Error(`${BASELINE_PATH}: missing files map`);
  }
  for (const [filePath, byRule] of Object.entries(raw.files)) {
    if (!SCAN_ROOTS.some((root) => filePath.startsWith(`${root}/`))) {
      throw new Error(`${BASELINE_PATH}: ${filePath} is outside SCAN_ROOTS`);
    }
    if (!byRule || typeof byRule !== 'object' || Array.isArray(byRule)) {
      throw new Error(
        `${BASELINE_PATH}: ${filePath} must map rules to positive integer counts`
      );
    }
    for (const [rule, count] of Object.entries(byRule)) {
      if (!Object.hasOwn(RULES, rule)) {
        throw new Error(
          `${BASELINE_PATH}: ${filePath} has unknown rule ${rule}`
        );
      }
      if (!Number.isInteger(count) || count <= 0) {
        throw new Error(
          `${BASELINE_PATH}: ${filePath} ${rule} count must be a positive integer`
        );
      }
    }
  }
  if (checkTotals) {
    const expected = totals(raw.files);
    const actual =
      raw.totals && typeof raw.totals === 'object' && !Array.isArray(raw.totals)
        ? sortKeys(raw.totals)
        : null;
    if (!actual || JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(
        `${BASELINE_PATH}: totals do not match files; run node scripts/ci/shadcn-lint.mjs --write-baseline.`
      );
    }
  }
  return raw.files;
}

export function readBaseline(root = ROOT, options = {}) {
  const raw = JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8'));
  return validateBaseline(raw, options);
}

export function formatBaseline(files) {
  return `${JSON.stringify(
    {
      totals: totals(files),
      files,
    },
    null,
    2
  )}\n`;
}

function main(argv) {
  const { counts: current, details } = scan();
  if (argv.includes('--no-baseline')) {
    const summary = totals(current);
    console.log(JSON.stringify(summary, null, 2));
    return Object.keys(summary).length > 0 ? 1 : 0;
  }
  const writeBaseline = argv.includes('--write-baseline');
  let baseline;
  try {
    baseline = readBaseline(ROOT, { checkTotals: !writeBaseline });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
  const { regressions, shrinkable } = compare(current, baseline);
  if (writeBaseline && regressions.length === 0) {
    const next = shrinkBaseline(current, baseline);
    writeFileSync(join(ROOT, BASELINE_PATH), formatBaseline(next));
    console.log(`Baseline totals: ${JSON.stringify(totals(next))}`);
  }
  for (const item of regressions) {
    console.error(
      `${item.path}: ${item.rule} ${item.count} > ${item.allowed}. ${item.hint}`
    );
    const items = details[item.path]?.[item.rule] ?? [];
    for (const diag of items.slice(0, 5)) {
      const loc = diag.line ? `:${diag.line}` : '';
      console.error(`  ${item.path}${loc} — ${diag.message}`);
    }
    if (items.length > 5) {
      console.error(`  ... and ${items.length - 5} more ${item.rule} findings`);
    }
  }
  if (!writeBaseline && shrinkable.length > 0) {
    console.log(
      `${shrinkable.length} baseline entries can shrink; run node scripts/ci/shadcn-lint.mjs --write-baseline.`
    );
  }
  return regressions.length > 0 ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
