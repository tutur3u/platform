#!/usr/bin/env node
/**
 * CSV / XLSX formula-injection guard. Every CSV or XLSX export of user text in
 * apps/** and packages/** must go through the shared escaping helper,
 * `@tuturuuu/utils/csv-safe` (or `@tuturuuu/utils/spreadsheet-text`, which
 * delegates to it). A file is flagged when it:
 *
 * - serializes with papaparse (`jsonToCSV(`, `unparse(`): use the helper's
 *   `objectRowsToSafeCsv` / `matrixToSafeCsv` instead;
 * - hand-rolls CSV (a `csvCell`/`escapeCsv`-style builder, or `.join(',')` in a
 *   file about CSV), produces `text/csv` output, or writes sheets with
 *   `aoa_to_sheet` / `json_to_sheet` / `sheet_add_*` / exceljs, without
 *   importing the helper directly or through one local module that does.
 *
 * Packages without workspace runtime dependencies keep a verbatim copy of the
 * trigger pattern (MIRRORS); the guard fails when a copy drifts. ALLOWLIST
 * entries are exempt, each states why, and an entry that no longer exports
 * CSV/XLSX fails as stale.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HELPER_PATH = 'packages/utils/src/csv-safe.ts';
const APPROVED_IMPORTS = [
  '@tuturuuu/utils/csv-safe',
  '@tuturuuu/utils/spreadsheet-text',
];
const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const EXCLUDED = [
  /(?:^|\/)node_modules\//,
  /(?:^|\/)\.next\//,
  /(?:^|\/)dist\//,
  /\.(?:test|spec)\.[cm]?[jt]sx?$/,
  /(?:^|\/)__tests__\//,
  /(?:^|\/)e2e\//,
  /\.d\.ts$/,
  /\.min\.js$/,
  // Paused runtimes (apps/docs/build/devops/active-runtime.mdx).
  /^apps\/(?:backend|tanstack-web)\//,
];

const ALLOWLIST = new Map([
  [
    'packages/ui/src/components/ui/office/sheets/sheets-file-menu.tsx',
    'Spreadsheet editor download: CSV text comes from office-sheets-core exportCsv, whose guardCsvText mirrors the trigger (MIRRORS).',
  ],
  ...['attendance/route.ts', 'polls/route.ts', 'quiz-arena/route.ts'].map(
    (route) => [
      `packages/meet-core/src/routes/api/meet-call/[meetingId]/${route}`,
      'Serves CSV built by the packages/realtime room service with spreadsheetCsvCell (MIRRORS).',
    ]
  ),
  [
    'apps/contacts/src/app/[locale]/[wsId]/users/topic-announcements/topic-announcements-import.tsx',
    'Import template with one static sample row; no user data is written.',
  ],
]);

/** Verbatim copies of the trigger in packages with no workspace dependencies. */
const MIRRORS = [
  'packages/realtime/src/meet/csv-cell.ts',
  'packages/office-sheets-core/file-csv.ts',
];

const RULES = {
  serializer: /\b(?:jsonToCSV|unparse)\s*\(/,
  builder:
    /\b(?:function|const|let)\s+(?:\w*csv\w*(?:cell|field|value|escape|quote)\w*|escape\w*csv\w*|quote\w*csv\w*)\b/i,
  csvMarker: /\b(?:const|let|var|function)\s+\w*csv\w*/i,
  join: /\.join\(\s*(['"`]),\1\s*\)/,
  csvOutput:
    /(?:type|content-?type|contentType)['"]?\s*[:=,]\s*['"`]text\/csv|['"`]text\/csv[^'"`]*['"`]\s*\)|\?\s*['"`]text\/csv/i,
  sheet:
    /\b(?:aoa_to_sheet|json_to_sheet|sheet_add_aoa|sheet_add_json)\s*\(|['"]exceljs['"]/,
};

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

function firstMatch(source, pattern) {
  const match = pattern.exec(source);
  return match ? lineOf(source, match.index) : undefined;
}

function importSpecifiers(source) {
  const specifiers = [];
  const pattern =
    /\b(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(pattern)) {
    specifiers.push(match[1] ?? match[2]);
  }
  return specifiers;
}

function importsApproved(source) {
  return importSpecifiers(source).some((specifier) =>
    APPROVED_IMPORTS.includes(specifier)
  );
}

/** `apps/<app>/src` or `packages/<pkg>/src` for `@/` alias resolution. */
function aliasRoot(file) {
  const [scope, name] = file.split('/');
  return scope && name ? `${scope}/${name}/src` : undefined;
}

function resolveLocal(file, specifier, files) {
  let base;
  if (specifier.startsWith('.')) {
    base = path.posix.join(path.posix.dirname(file), specifier);
  } else if (specifier.startsWith('@/')) {
    const root = aliasRoot(file);
    if (!root) return undefined;
    base = path.posix.join(root, specifier.slice(2));
  } else {
    return undefined;
  }
  const candidates = [
    base,
    ...['.ts', '.tsx', '.js', '.mjs'].map((ext) => base + ext),
    ...['/index.ts', '/index.tsx', '/index.js'].map((ext) => base + ext),
  ];
  return candidates.find((candidate) => files.has(candidate));
}

/**
 * Direct import of the helper, or of one local module that imports it (or is
 * a verified mirror).
 */
function reachesHelper(file, source, files) {
  if (importsApproved(source)) return true;
  return importSpecifiers(source).some((specifier) => {
    const target = resolveLocal(file, specifier, files);
    return (
      target !== undefined &&
      (MIRRORS.includes(target) || importsApproved(files.get(target)))
    );
  });
}

function triggerLiteral(helperSource) {
  const match =
    /export const SPREADSHEET_FORMULA_TRIGGER\s*=\s*(\/.+\/[a-z]*);/.exec(
      helperSource ?? ''
    );
  return match?.[1];
}

/** `[rule, line]` pairs for each CSV/XLSX export signal in `source`. */
function exportSignals(source) {
  return [
    ['serializer', firstMatch(source, RULES.serializer)],
    ['builder', firstMatch(source, RULES.builder)],
    ['csv-output', firstMatch(source, RULES.csvOutput)],
    ['sheet', firstMatch(source, RULES.sheet)],
    [
      'join',
      RULES.csvMarker.test(source) ? firstMatch(source, RULES.join) : undefined,
    ],
  ].filter(([, line]) => line !== undefined);
}

/**
 * @param {Map<string, string>} files repo-relative path -> source
 * @returns {{ file: string, line: number, rule: string, message: string }[]}
 */
function findCsvExportViolations(files) {
  const violations = [];
  const trigger = triggerLiteral(files.get(HELPER_PATH));
  if (!trigger) {
    violations.push({
      file: HELPER_PATH,
      line: 1,
      rule: 'helper',
      message: 'SPREADSHEET_FORMULA_TRIGGER literal not found',
    });
  }

  for (const file of [...ALLOWLIST.keys(), ...MIRRORS]) {
    if (!files.has(file)) {
      violations.push({
        file,
        line: 1,
        rule: 'stale-entry',
        message: 'allowlisted or mirrored file no longer exists',
      });
    }
  }

  for (const [file, source] of files) {
    if (file === HELPER_PATH) continue;
    if (ALLOWLIST.has(file)) {
      if (exportSignals(source).length === 0) {
        violations.push({
          file,
          line: 1,
          rule: 'stale-entry',
          message: 'allowlisted file no longer exports CSV/XLSX; remove it',
        });
      }
      continue;
    }
    if (MIRRORS.includes(file)) {
      if (trigger && !source.includes(trigger)) {
        violations.push({
          file,
          line: 1,
          rule: 'mirror',
          message: `must contain the shared trigger ${trigger} verbatim`,
        });
      }
      continue;
    }

    const signals = exportSignals(source);
    if (signals[0]?.[0] === 'serializer') {
      const [, serializerLine] = signals[0];
      violations.push({
        file,
        line: serializerLine,
        rule: 'serializer',
        message:
          'papaparse serialization; use objectRowsToSafeCsv or matrixToSafeCsv from @tuturuuu/utils/csv-safe',
      });
      continue;
    }

    if (signals.length === 0 || reachesHelper(file, source, files)) continue;

    const [rule, line] = signals[0];
    violations.push({
      file,
      line,
      rule,
      message:
        'CSV/XLSX export without @tuturuuu/utils/csv-safe; escape user text with the shared helper',
    });
  }
  return violations;
}

function listSourceFiles() {
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
  const result = spawnSync('git', [...args, 'apps', 'packages'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'git ls-files failed');
  }
  return result.stdout
    .split('\0')
    .filter(
      (file) =>
        file &&
        SOURCE_EXTENSIONS.test(file) &&
        !EXCLUDED.some((pattern) => pattern.test(file))
    );
}

function loadRepoFiles(root = ROOT) {
  const files = new Map();
  for (const file of listSourceFiles()) {
    const absolute = path.join(root, file);
    if (fs.existsSync(absolute)) {
      files.set(file, fs.readFileSync(absolute, 'utf8'));
    }
  }
  return files;
}

function main() {
  const violations = findCsvExportViolations(loadRepoFiles());
  if (violations.length === 0) {
    console.log('CSV/XLSX exports use the shared formula-escaping helper.');
    return;
  }
  for (const { file, line, rule, message } of violations) {
    console.error(`${file}:${line} [${rule}] ${message}`);
  }
  process.exitCode = 1;
}

if (require.main === module) main();

module.exports = {
  ALLOWLIST,
  MIRRORS,
  findCsvExportViolations,
  loadRepoFiles,
};
