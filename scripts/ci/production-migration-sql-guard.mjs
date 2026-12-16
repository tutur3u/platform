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

const IDENT_CHAR = /[A-Za-z0-9_$\u0080-￿]/;
const DOLLAR_TAG = /\$(?:[A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/y;
// A single-quoted literal in one of these positions is executable SQL: a DO
// block, a routine body after AS, or a static EXECUTE string.
const CODE_STRING_CONTEXT =
  /\b(?:do(?:\s+language\s+(?:"[^"]*"|\w+))?|as|execute)\s*$/i;
// TRUNCATE is destructive everywhere except as a privilege (GRANT, REVOKE,
// privilege lists) or as a trigger event (BEFORE/AFTER ... OR TRUNCATE).
const BENIGN_BEFORE_TRUNCATE =
  /(?:\b(?:grant|revoke|for|before|after|or)|,)\s*$/i;
const NAME_PART = String.raw`(?:"[^"]*"|[^\s",;()*]+)`;
const ALTER_TABLE_TARGET = new RegExp(
  String.raw`^\s*(?:if\s+exists\s+)?(?:only\s+)?${NAME_PART}(?:\s*\.\s*${NAME_PART})*(?:\s*\*)?`,
  'i'
);
// Within ALTER TABLE, an action that starts with DROP removes a column unless
// it drops a constraint. ALTER [COLUMN] c DROP DEFAULT|NOT NULL|IDENTITY|
// EXPRESSION starts with ALTER and keeps the data.
const DROP_ACTION = /^\s*(drop)\b(?!\s*constraint\b)/i;

export class SqlScanError extends Error {}

const blank = (text) => text.replace(/[^\n]/g, ' ');

function unescapeLiteral(body, escapes) {
  let out = '';
  for (let i = 0; i < body.length; i += 1) {
    if (escapes && body[i] === '\\') {
      i += 1;
      out += body[i] ?? '';
    } else if (body[i] === "'" && body[i + 1] === "'") {
      out += "'";
      i += 1;
    } else out += body[i];
  }
  return out;
}

function skipBlockComment(sql, i) {
  let depth = 0;
  let j = i;
  while (j < sql.length) {
    if (sql.startsWith('/*', j)) {
      depth += 1;
      j += 2;
    } else if (sql.startsWith('*/', j)) {
      depth -= 1;
      j += 2;
      if (depth === 0) return j;
    } else j += 1;
  }
  throw new SqlScanError('unterminated block comment');
}

function quotedEnd(sql, i, escapes) {
  const quote = sql[i];
  let j = i + 1;
  for (;;) {
    if (j >= sql.length)
      throw new SqlScanError(
        quote === "'"
          ? 'unterminated string literal'
          : 'unterminated identifier'
      );
    if (escapes && sql[j] === '\\') j += 2;
    else if (sql[j] === quote && sql[j + 1] === quote) j += 2;
    else if (sql[j] === quote) return j;
    else j += 1;
  }
}

// Lexes SQL with PostgreSQL's quoting rules. Returns the text with comments
// removed and every literal and quoted identifier blanked (newlines kept, so
// offsets match the normalized source), plus the bodies of dollar-quoted
// literals and of single-quoted code literals, which are scanned on their own.
// CR and CRLF become LF first, since both end a line comment.
export function lexSql(source) {
  const sql = source.replace(/\r\n?/g, '\n');
  let text = '';
  const bodies = [];
  let i = 0;
  while (i < sql.length) {
    const char = sql[i];
    const prev = sql[i - 1] ?? '';
    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end;
      text += blank(sql.slice(i, stop));
      i = stop;
    } else if (sql.startsWith('/*', i)) {
      const end = skipBlockComment(sql, i);
      text += blank(sql.slice(i, end));
      i = end;
    } else if (char === '$' && !IDENT_CHAR.test(prev)) {
      DOLLAR_TAG.lastIndex = i;
      const tag = DOLLAR_TAG.exec(sql)?.[0];
      if (!tag) {
        text += char;
        i += 1;
        continue;
      }
      const start = i + tag.length;
      const end = sql.indexOf(tag, start);
      if (end === -1)
        throw new SqlScanError('unterminated dollar-quoted string');
      bodies.push({ text: sql.slice(start, end), offset: start });
      text += `'${blank(sql.slice(i + 1, end + tag.length - 1))}'`;
      i = end + tag.length;
    } else if (char === "'" || char === '"') {
      // Backslash escapes apply only to E'...' strings, where E is a token of
      // its own rather than the last letter of a word.
      const escapes =
        char === "'" && /[eE]/.test(prev) && !IDENT_CHAR.test(sql[i - 2] ?? '');
      const end = quotedEnd(sql, i, escapes);
      const head = escapes ? text.slice(0, -1) : text;
      if (char === "'" && CODE_STRING_CONTEXT.test(head))
        bodies.push({
          text: unescapeLiteral(sql.slice(i + 1, end), escapes),
          offset: i + 1,
        });
      text += char + blank(sql.slice(i + 1, end)) + char;
      i = end + 1;
    } else {
      text += char;
      i += 1;
    }
  }
  return { sql, text, bodies };
}

export const stripSqlComments = (sql) => lexSql(sql).text;

// Splits ALTER TABLE actions at top-level commas.
function* alterTableDrops(text) {
  for (const statement of text.matchAll(
    /\balter\s+(?:foreign\s+)?table\b([^;]*)/gi
  )) {
    const body = statement[1];
    const bodyAt = statement.index + statement[0].length - body.length;
    const target = ALTER_TABLE_TARGET.exec(body);
    let start = target ? target[0].length : 0;
    let depth = 0;
    for (let j = start; j <= body.length; j += 1) {
      const char = body[j];
      if (char === '(') depth += 1;
      else if (char === ')') depth -= 1;
      else if (j === body.length || (char === ',' && depth === 0)) {
        const action = body.slice(start, j);
        const drop = target
          ? DROP_ACTION.exec(action)
          : /\b(drop)\b(?!\s*constraint\b)/i.exec(action);
        if (drop) yield bodyAt + start + drop.index + drop[0].indexOf(drop[1]);
        start = j + 1;
      }
    }
  }
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

export function findDestructive(source, firstLine = 1) {
  const { sql, text, bodies } = lexSql(source);
  const findings = [];
  const add = (kind, index) =>
    findings.push({ kind, line: firstLine + lineAt(text, index) - 1 });
  for (const match of text.matchAll(/\bdrop\s+table\b/gi))
    add('drop-table', match.index);
  for (const match of text.matchAll(/\bdrop\s+schema\b/gi))
    add('drop-schema', match.index);
  for (const match of text.matchAll(/\btruncate\b/gi))
    if (
      !BENIGN_BEFORE_TRUNCATE.test(
        text.slice(Math.max(0, match.index - 64), match.index)
      )
    )
      add('truncate', match.index);
  for (const index of alterTableDrops(text)) add('drop-column', index);
  for (const body of bodies) {
    const line = firstLine + lineAt(sql, body.offset) - 1;
    try {
      findings.push(...findDestructive(body.text, line));
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      findings.push({ kind: `unreadable-body (${error.message})`, line });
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
