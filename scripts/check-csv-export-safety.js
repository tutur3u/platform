#!/usr/bin/env node
/**
 * CSV / XLSX formula-injection guard. Every CSV or XLSX export of user text in
 * apps/** and packages/** must go through the shared escaping helper,
 * `@tuturuuu/utils/csv-safe` (or `@tuturuuu/utils/spreadsheet-text`, which
 * delegates to it). A file is flagged when it:
 *
 * - serializes with papaparse (`jsonToCSV(`, `unparse(`) or imports a CSV
 *   writer library (`csv-stringify`, `@fast-csv/format`, or `fast-csv` for
 *   anything but its `parse*` functions): use the helper's
 *   `objectRowsToSafeCsv` / `matrixToSafeCsv` instead;
 * - hand-rolls CSV (a `csvCell`/`escapeCsv`-style builder, or `.join(',')` in a
 *   file about CSV), produces `text/csv` or `text/tab-separated-values`
 *   output (as a literal, or through a constant assigned in the same file),
 *   writes TSV (a `.tsv` download, or `.join('\t')` inside a CSV/TSV-named
 *   binding), or writes sheets with `aoa_to_sheet` / `json_to_sheet` /
 *   `sheet_add_*` / `table_to_book` / `table_to_sheet` (called, optionally
 *   called, called with type arguments or `!`, through `.call` / `.apply` /
 *   `.bind`, bracket-accessed, renamed, imported `as` an alias or aliased,
 *   also as an instantiation expression; comments count too, so reword a
 *   comment that names a writer call; any other writer reference in code,
 *   such as a callback, counts as well, but not a truthiness or `typeof`
 *   check or a name inside a string, JSX text or comment) or exceljs, without
 *   importing the helper directly or through one local module that does
 *   (`import type` and `type`-only specifiers do not count);
 * - imports the helper but still builds CSV or fills a sheet from values
 *   that never pass through it (see `unescapedCsvSignals` and
 *   `check-csv-export-safety/sheet-writers.js`).
 *
 * Packages without workspace runtime dependencies keep a verbatim copy of the
 * trigger pattern (MIRRORS); the guard fails unless the mirror's
 * `const SPREADSHEET_FORMULA_TRIGGER = ...` assignment, outside comments, holds
 * that exact literal. ALLOWLIST entries are exempt, each states why, and an
 * entry that no longer exports CSV/XLSX fails as stale. LINE_EXEMPTIONS
 * (`check-csv-export-safety/line-exemptions.js`) exempt single exact lines
 * and check the rest of the file as usual.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  bindings,
  clauseEntries,
  closingIndex,
  decodeIdentifierEscapes,
  escapeRegExp,
  imports,
  lineOf,
  mentionsAny,
  stripComments,
} = require('./check-csv-export-safety/scan.js');
const {
  sheetWriterSignals,
} = require('./check-csv-export-safety/sheet-writers.js');
const { codeView } = require('./check-csv-export-safety/code-view.js');
const {
  WRITER_NAMES,
  firstSheetForm,
} = require('./check-csv-export-safety/writer-refs.js');
const {
  LINE_EXEMPTIONS,
  maskExemptLines,
} = require('./check-csv-export-safety/line-exemptions.js');

const ROOT = path.resolve(__dirname, '..');
const HELPER_PATH = 'packages/utils/src/csv-safe.ts';
const APPROVED_IMPORTS = [
  '@tuturuuu/utils/csv-safe',
  '@tuturuuu/utils/spreadsheet-text',
];
const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** TypeScript files without JSX, where `<T>x` is a prefix cast. */
const NO_JSX = /\.[cm]?ts$/;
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
  'apps/lumen/app/src/domain/export.ts',
  'apps/mobile-react-native/src/features/finance/transactionExportLogic.ts',
  'apps/desktop/app/pages/src/domain/export.ts',
];

/** Any writer name; files without one need no code view. */
const WRITER_NAME = new RegExp(WRITER_NAMES);
const CSV_MIME = String.raw`text\/(?:csv|tab-separated-values)`;
const RULES = {
  serializer: /\b(?:jsonToCSV|unparse)\s*\(/,
  csvLibrary: /^(?:csv-stringify(?:\/[\w./-]*)?|@fast-csv\/format|fast-csv)$/,
  builder:
    /\b(?:function|const|let)\s+(?:\w*csv\w*(?:cell|field|value|escape|quote)\w*|escape\w*csv\w*|quote\w*csv\w*)\b/i,
  csvMarker: /\b(?:const|let|var|function)\s+\w*csv\w*/i,
  join: /\.join\(\s*(['"`]),\1\s*\)/,
  csvOutput: new RegExp(
    String.raw`(?:type|content-?type|contentType)['"]?\s*[:=,]\s*['"\x60]${CSV_MIME}|['"\x60]${CSV_MIME}[^'"\x60]*['"\x60]\s*\)|\?\s*['"\x60]${CSV_MIME}`,
    'i'
  ),
  mimeConstant: new RegExp(
    String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*['"\x60]${CSV_MIME}[^'"\x60]*['"\x60]`,
    'gi'
  ),
  alias:
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*([A-Za-z_$][\w$]*)\s*[;\n]/g,
  tsvDownload:
    /(?:download|file_?name)\w*['"]?\s*[:=,(]\s*[^;\n]*\.tsv['"\x60]/i,
  cellJoin: /\.join\(\s*(['"`])(?:,|\\t)\1\s*\)/,
  tabJoin: /\.join\(\s*(['"`])\\t\1\s*\)/,
  csvName: /[ct]sv/i,
  builderName:
    /^(?:\w*csv\w*(?:cell|field|value|escape|quote)\w*|escape\w*csv\w*|quote\w*csv\w*)$/i,
};

function firstMatch(source, pattern) {
  const match = pattern.exec(source);
  return match ? lineOf(source, match.index) : undefined;
}

/** Specifiers of imports that load code; type-only imports are erased. */
function importSpecifiers(source) {
  return imports(source)
    .filter(({ typeOnly }) => !typeOnly)
    .map(({ specifier }) => specifier);
}

/** Line of the first CSV writer library import; `fast-csv` `parse*` is read-only. */
function csvLibraryImport(source) {
  for (const entry of imports(source)) {
    if (entry.typeOnly || !RULES.csvLibrary.test(entry.specifier)) continue;
    const named = entry.clause.trim();
    const parseOnly =
      entry.specifier === 'fast-csv' &&
      /^\{[^}]*\}$/.test(named) &&
      clauseEntries(named).every(([imported]) => imported.startsWith('parse'));
    if (!parseOnly) return lineOf(source, entry.index);
  }
  return undefined;
}

/**
 * Names bound to a CSV/TSV MIME string in this file, directly or through
 * `const alias = NAME` chains. Constants imported from other files are not
 * traced.
 */
function csvMimeNames(source) {
  const names = new Set(
    [...source.matchAll(RULES.mimeConstant)].map((match) => match[1])
  );
  for (let grew = names.size > 0; grew;) {
    grew = false;
    for (const [, alias, target] of source.matchAll(RULES.alias)) {
      if (names.has(target) && !names.has(alias)) {
        names.add(alias);
        grew = true;
      }
    }
  }
  return names;
}

/**
 * Line where a `csvMimeNames` constant is used as a type, header value,
 * ternary branch or final call argument.
 */
function mimeConstantOutput(source) {
  const lines = [...csvMimeNames(source)].map((name) => {
    const id = `${escapeRegExp(name)}(?![\\w$])`;
    const shorthand = name === 'type' ? String.raw`|[{,]\s*type\s*[,}]` : '';
    return firstMatch(
      source,
      new RegExp(
        String.raw`(?:type|content-?type|contentType)['"]?\s*[:,]\s*${id}|,\s*${id}\s*\)|\?\s*${id}${shorthand}`,
        'i'
      )
    );
  });
  return lines.filter((line) => line !== undefined).sort((a, b) => a - b)[0];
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

/** Local names imported from the helper, or from a local module reaching it. */
function helperNames(file, code, files) {
  const names = new Set();
  for (const { clause, specifier, typeOnly } of imports(code)) {
    if (typeOnly) continue;
    const target = APPROVED_IMPORTS.includes(specifier)
      ? specifier
      : resolveLocal(file, specifier, files);
    const reaches =
      target !== undefined &&
      (APPROVED_IMPORTS.includes(target) ||
        MIRRORS.includes(target) ||
        importsApproved(files.get(target)));
    if (!reaches) continue;
    for (const [, local] of clauseEntries(clause, { values: true })) {
      names.add(local);
    }
  }
  return names;
}

/**
 * Best-effort check for files that import the helper yet still hand-build
 * CSV. A binding is escaped when its statement mentions a helper import or
 * another escaped binding (computed to a fixpoint, so local wrappers count).
 * Reported, per unescaped binding:
 *
 * - `builder`: a `csvCell`/`escapeCsv`-style builder;
 * - `join`: a CSV/TSV-named binding containing `.join(',')` or `.join('\t')`;
 * - `csv-output`: a `new Blob([...])`, `new File([...])` or `new Response(...)`
 *   with a CSV/TSV MIME type whose body joins cells inline, or names the
 *   latest earlier binding that does, without mentioning an escaped name;
 * - `sheet`: a sheet writer call given unescaped data, or a DOM table writer
 *   (`check-csv-export-safety/sheet-writers.js`).
 *
 * Mentioning an escaped name anywhere in the statement counts as escaping
 * every cell in it, and values from other modules are trusted, so this
 * catches unescaped joins but cannot prove each cell is escaped.
 */
function unescapedCsvSignals(file, source, files) {
  const code = stripComments(source);
  const all = bindings(code);
  const safe = helperNames(file, code, files);
  const escaped = new Set();
  for (let grew = true; grew;) {
    grew = false;
    for (const binding of all) {
      if (!escaped.has(binding) && mentionsAny(binding.body, safe)) {
        escaped.add(binding);
        safe.add(binding.name);
        grew = true;
      }
    }
  }
  const unescapedJoin = (binding) =>
    !escaped.has(binding) && RULES.cellJoin.test(binding.body);

  const signals = [];
  for (const binding of all) {
    if (escaped.has(binding)) continue;
    if (RULES.builderName.test(binding.name)) {
      signals.push(['builder', lineOf(code, binding.start)]);
    } else if (RULES.csvName.test(binding.name) && unescapedJoin(binding)) {
      signals.push(['join', lineOf(code, binding.start)]);
    }
  }

  const csvMime = new RegExp(CSV_MIME, 'i');
  const mimeNames = csvMimeNames(code);
  for (const match of code.matchAll(/\bnew\s+(?:Blob|File|Response)\s*\(/g)) {
    const paren = match.index + match[0].length - 1;
    const callEnd = closingIndex(code, paren);
    const call = code.slice(match.index, callEnd + 1);
    if (!csvMime.test(call) && !mentionsAny(call, mimeNames)) continue;
    const parts = /^\s*\[/.exec(code.slice(paren + 1));
    const bodyStart = parts ? paren + 1 + parts[0].length - 1 : paren;
    const body = code.slice(bodyStart + 1, closingIndex(code, bodyStart));
    const inline = RULES.cellJoin.test(body) && !mentionsAny(body, safe);
    const named = /^\s*([A-Za-z_$][\w$]*)\s*(?:[,\])]|$)/.exec(body)?.[1];
    const origin = all
      .filter(
        (binding) => binding.name === named && binding.start < match.index
      )
      .at(-1);
    if (inline || (origin && unescapedJoin(origin))) {
      signals.push(['csv-output', lineOf(code, match.index)]);
    }
  }
  signals.push(
    ...sheetWriterSignals(code, (text) => mentionsAny(text, safe), source, {
      jsx: !NO_JSX.test(file),
    })
  );
  return signals.sort((a, b) => a[1] - b[1]);
}

/** Literal assigned to `SPREADSHEET_FORMULA_TRIGGER` outside comments. */
function triggerLiteral(source, exported = false) {
  const prefix = exported ? String.raw`export\s+` : String.raw`(?:export\s+)?`;
  const pattern = new RegExp(
    String.raw`(?:^|[;\n])\s*${prefix}const\s+SPREADSHEET_FORMULA_TRIGGER\s*(?::[^=;]+)?=\s*(\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*)\s*;`,
    'g'
  );
  const literals = [...stripComments(source ?? '').matchAll(pattern)].map(
    (match) => match[1]
  );
  return literals.length === 1 ? literals[0] : undefined;
}

/** `[rule, line]` pairs for each CSV/XLSX export signal in `source`. */
function exportSignals(source, file) {
  return [
    ['serializer', firstMatch(source, RULES.serializer)],
    ['csv-library', csvLibraryImport(source)],
    ['builder', firstMatch(source, RULES.builder)],
    ['csv-output', firstMatch(source, RULES.csvOutput)],
    ['csv-output', mimeConstantOutput(source)],
    ['sheet', sheetExport(source, !NO_JSX.test(file))],
    [
      'join',
      RULES.csvMarker.test(source) ? firstMatch(source, RULES.join) : undefined,
    ],
    ['tsv', firstMatch(source, RULES.tsvDownload)],
    ['tsv', tabJoinInCsvBinding(source)],
  ].filter(([, line]) => line !== undefined);
}

/**
 * Line of the first sheet writer form or exceljs import, comments included,
 * or of another writer reference outside comments, strings and JSX text.
 */
function sheetExport(source, jsx) {
  const view = WRITER_NAME.test(source) ? codeView(source, { jsx }) : source;
  const index = firstSheetForm(source, view);
  return index === -1 ? undefined : lineOf(source, index);
}

/** Line of a `.join('\t')` inside a CSV/TSV-named binding. */
function tabJoinInCsvBinding(source) {
  if (!RULES.tabJoin.test(source) || !RULES.csvName.test(source)) {
    return undefined;
  }
  const code = stripComments(source);
  const binding = bindings(code).find(
    ({ name, body }) => RULES.csvName.test(name) && RULES.tabJoin.test(body)
  );
  return binding ? lineOf(code, binding.start) : undefined;
}

const BLOCKING_MESSAGES = {
  serializer:
    'papaparse serialization; use objectRowsToSafeCsv or matrixToSafeCsv from @tuturuuu/utils/csv-safe',
  'csv-library':
    'CSV writer library; use objectRowsToSafeCsv or matrixToSafeCsv from @tuturuuu/utils/csv-safe',
};

const UNESCAPED_MESSAGES = {
  sheet:
    'sheet written from data that never passes through @tuturuuu/utils/csv-safe; escape the rows with escapeSpreadsheetMatrix, escapeSpreadsheetRows or escapeSpreadsheetFormula',
  dom: 'DOM table writer, whose cell text cannot be escaped; read the table into an array of rows and write them with aoa_to_sheet(escapeSpreadsheetMatrix(rows))',
  csv: 'CSV built from values that never pass through @tuturuuu/utils/csv-safe; escape each cell with the helper',
};

/**
 * @param {Map<string, string>} files repo-relative path -> source
 * @returns {{ file: string, line: number, rule: string, message: string }[]}
 */
function findCsvExportViolations(files) {
  const violations = [];
  const trigger = triggerLiteral(files.get(HELPER_PATH), true);
  if (!trigger) {
    violations.push({
      file: HELPER_PATH,
      line: 1,
      rule: 'helper',
      message: 'SPREADSHEET_FORMULA_TRIGGER literal not found',
    });
  }

  for (const file of [
    ...ALLOWLIST.keys(),
    ...LINE_EXEMPTIONS.keys(),
    ...MIRRORS,
  ]) {
    if (!files.has(file)) {
      violations.push({
        file,
        line: 1,
        rule: 'stale-entry',
        message: 'allowlisted or mirrored file no longer exists',
      });
    }
  }

  for (const [file, raw] of files) {
    if (file === HELPER_PATH) continue;
    // `utils.\u0061oa_to_sheet` names the same writer as its plain spelling.
    let source = decodeIdentifierEscapes(raw);
    const exemption = LINE_EXEMPTIONS.get(file);
    if (exemption) {
      const masked = maskExemptLines(source, exemption.lines, (text) =>
        exportSignals(text, file)
      );
      for (const problem of masked.problems)
        violations.push({ file, ...problem });
      source = masked.source;
    }
    if (ALLOWLIST.has(file)) {
      if (exportSignals(source, file).length === 0) {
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
      if (trigger && triggerLiteral(raw) !== trigger) {
        violations.push({
          file,
          line: 1,
          rule: 'mirror',
          message: `must assign the shared trigger ${trigger} to one const SPREADSHEET_FORMULA_TRIGGER`,
        });
      }
      continue;
    }

    const signals = exportSignals(source, file);
    const blocking = signals.find(([rule]) => rule in BLOCKING_MESSAGES);
    if (blocking) {
      const [rule, line] = blocking;
      violations.push({ file, line, rule, message: BLOCKING_MESSAGES[rule] });
      continue;
    }

    if (signals.length === 0) continue;
    if (reachesHelper(file, source, files)) {
      for (const [rule, line, kind] of unescapedCsvSignals(
        file,
        source,
        files
      )) {
        violations.push({
          file,
          line,
          rule,
          message:
            UNESCAPED_MESSAGES[kind ?? (rule === 'sheet' ? rule : 'csv')],
        });
      }
      continue;
    }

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
  LINE_EXEMPTIONS,
  MIRRORS,
  findCsvExportViolations,
  loadRepoFiles,
};
