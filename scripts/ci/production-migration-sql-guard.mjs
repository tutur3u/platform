#!/usr/bin/env node
// Classifies the migration SQL pending between the last production migration
// marker and the target. Automatic production application admits only newly
// added, regular, timestamped migration files without destructive statements.
// Edited, deleted or renamed migrations, symlinks, unexpected files, SQL the
// scanner cannot read and destructive statements refuse, so they go through a
// reviewed manual path with a verified backup.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

export const MIGRATIONS_DIR = 'apps/database/supabase/migrations';
const MIGRATION_FILE =
  /^apps\/database\/supabase\/migrations\/\d{14}_[a-z0-9_]+\.sql$/;
const SHA = /^[0-9a-f]{40}$/;
const REGULAR_FILE_MODE = '100644';

// Matched against SQL with comments removed and string literals and quoted
// identifiers blanked. Dollar-quoted bodies stay visible, so statements inside
// DO blocks and function bodies count. Whitespace includes newlines.
const STATEMENT_START = String.raw`(?:^|;|\(|\b(?:begin|then|else|loop|do)\b|\$[a-z_0-9]*\$)\s*`;
const DESTRUCTIVE = [
  { kind: 'drop-table', pattern: /\bdrop\s+table\b/gi },
  { kind: 'drop-schema', pattern: /\bdrop\s+schema\b/gi },
  {
    kind: 'truncate',
    pattern: new RegExp(`${STATEMENT_START}(truncate)\\b`, 'gi'),
  },
  {
    // ALTER TABLE ... DROP [COLUMN] [IF EXISTS] name. Other DROP forms inside
    // ALTER TABLE (constraint, default, not null, identity, expression) and
    // ALTER COLUMN ... DROP ... keep the data.
    kind: 'drop-column',
    pattern:
      /\balter\s+table\b[^;]*?\b(drop)\s+(?!constraint\b|default\b|not\s+null\b|identity\b|expression\b)/gi,
  },
];

export class SqlScanError extends Error {}

// Removes comments (nested block comments included) and blanks the inside of
// string literals and quoted identifiers, keeping newlines for line numbers.
export function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  const blank = (text) => text.replace(/[^\n]/g, ' ');
  while (i < sql.length) {
    const char = sql[i];
    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i);
      out += blank(sql.slice(i, end === -1 ? sql.length : end));
      i = end === -1 ? sql.length : end;
    } else if (sql.startsWith('/*', i)) {
      let depth = 0;
      let j = i;
      while (j < sql.length) {
        if (sql.startsWith('/*', j)) {
          depth += 1;
          j += 2;
        } else if (sql.startsWith('*/', j)) {
          depth -= 1;
          j += 2;
          if (depth === 0) break;
        } else j += 1;
      }
      if (depth !== 0) throw new SqlScanError('unterminated block comment');
      out += blank(sql.slice(i, j));
      i = j;
    } else if (char === "'" || char === '"') {
      const escapes = char === "'" && /[eE]/.test(sql[i - 1] ?? '');
      let j = i + 1;
      for (;;) {
        if (j >= sql.length)
          throw new SqlScanError(
            char === "'"
              ? 'unterminated string literal'
              : 'unterminated identifier'
          );
        if (escapes && sql[j] === '\\') j += 2;
        else if (sql[j] === char && sql[j + 1] === char) j += 2;
        else if (sql[j] === char) break;
        else j += 1;
      }
      out += char + blank(sql.slice(i + 1, j)) + char;
      i = j + 1;
    } else {
      out += char;
      i += 1;
    }
  }
  return out;
}

export function findDestructive(sql) {
  const text = stripSqlComments(sql);
  const findings = [];
  for (const { kind, pattern } of DESTRUCTIVE) {
    for (const match of text.matchAll(pattern)) {
      const at = match.index + (match[1] ? match[0].lastIndexOf(match[1]) : 0);
      const line = text.slice(0, at).split('\n').length;
      findings.push({ kind, line });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

// entries: [{ status, mode, path }] from `git diff --raw`.
// readFile(path) returns the target content of an added file.
export function classifyPending(entries, readFile) {
  const refusals = [];
  const pending = [];
  for (const { status, mode, path } of entries) {
    if (status !== 'A') {
      refusals.push(
        `${path}: status ${status}; applied migrations are never edited, deleted or renamed`
      );
      continue;
    }
    if (mode !== REGULAR_FILE_MODE) {
      refusals.push(`${path}: mode ${mode} is not a regular file`);
      continue;
    }
    if (!MIGRATION_FILE.test(path)) {
      refusals.push(`${path}: not a timestamped migration SQL file`);
      continue;
    }
    try {
      for (const { kind, line } of findDestructive(readFile(path)))
        refusals.push(`${path}:${line}: ${kind}`);
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      refusals.push(`${path}: ${error.message}`);
    }
    pending.push(path);
  }
  return { pending: pending.sort(), refusals };
}

// Parses `git diff --raw -z --no-renames`: ":<old> <new> <oldsha> <newsha> <S>\0<path>\0".
export function parseRaw(raw) {
  const fields = raw.split('\0');
  if (fields.at(-1) === '') fields.pop();
  const entries = [];
  for (let i = 0; i < fields.length; i += 2) {
    const meta = /^:([0-7]{6}) ([0-7]{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])$/.exec(
      fields[i]
    );
    const path = fields[i + 1];
    if (!meta || !path) throw new Error('malformed-raw-diff');
    entries.push({ status: meta[3], mode: meta[2], path });
  }
  return entries;
}

const annotation = (text) =>
  text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

function main() {
  const { BASE_SHA: base, TARGET_SHA: target } = process.env;
  if (!SHA.test(base ?? '') || !SHA.test(target ?? ''))
    throw new Error('BASE_SHA and TARGET_SHA must be full commit SHAs');
  const git = (args) =>
    execFileSync('git', args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  git(['merge-base', '--is-ancestor', base, target]);
  const entries = parseRaw(
    git([
      'diff',
      '--raw',
      '-z',
      '--no-abbrev',
      '--no-renames',
      '--no-ext-diff',
      base,
      target,
      '--',
      MIGRATIONS_DIR,
    ])
  );
  const { pending, refusals } = classifyPending(entries, (path) =>
    git(['show', `${target}:${path}`])
  );
  const summary = [
    `Pending production migration SQL ${base.slice(0, 12)}..${target.slice(0, 12)}: ${pending.length}`,
    ...pending.map((path) => `- ${path}`),
  ];
  console.log(summary.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
  if (refusals.length > 0) {
    for (const refusal of refusals)
      console.log(`::error::${annotation(refusal)}`);
    console.log(
      '::error::Automatic production migration refused. Apply destructive or edited migrations only through a reviewed manual path with a verified backup.'
    );
    process.exitCode = 1;
    return;
  }
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `has_migrations=${pending.length > 0}\n`
    );
}

if (import.meta.main) main();
