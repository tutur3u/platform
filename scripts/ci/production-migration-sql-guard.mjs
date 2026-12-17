#!/usr/bin/env node
// Classifies the migration SQL pending between the last production migration
// marker and the target. Automatic production application admits only newly
// added, regular, timestamped migration files without destructive statements.
// Edited, deleted or renamed migrations, symlinks, unexpected files, SQL the
// scanner cannot read and destructive statements refuse, so they go through a
// reviewed manual path with a verified backup.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

export const MIGRATIONS_DIR = 'apps/database/supabase/migrations';
const MIGRATION_FILE =
  /^apps\/database\/supabase\/migrations\/\d{14}_[a-z0-9_]+\.sql$/;
const SHA = /^[0-9a-f]{40}$/;
const REGULAR_FILE_MODE = '100644';

// Added migrations the scanner refuses but an independent SQL review admitted,
// each as one exact path and the sha256 of its exact git blob bytes. Any other
// path, and any byte change to a listed file, is scanned as usual.
export const REVIEWED_EXCEPTIONS = Object.freeze([
  Object.freeze({
    // A DO block seeding the shared mailboxes; staging has applied it.
    path: 'apps/database/supabase/migrations/20261217033100_seed_shared_mailboxes.sql',
    sha256: '83cda705fccb98abd2d51128d800ff5d1bca015214f4ba61f07fcac7a6e3ebab',
  }),
  Object.freeze({
    // A read-only DO block that raises one count as a notice; staging has
    // applied it.
    path: 'apps/database/supabase/migrations/20261217130000_office_create_item_restricted_parent.sql',
    sha256: '49863e1dfce0e5125adb490e9276636d5811c8c989e9a40281a64618773543d5',
  }),
]);

const isReviewedException = (path, bytes) => {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return REVIEWED_EXCEPTIONS.some(
    (entry) => entry.path === path && entry.sha256 === sha256
  );
};

const IDENT_CHAR = /[A-Za-z0-9_$\u0080-￿]/;
const DOLLAR_TAG = /\$(?:[A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/y;
const NOT_IDENT = String.raw`(?![A-Za-z0-9_$\u0080-\uffff])`;
// PostgreSQL joins string literals separated by whitespace that holds a
// newline (line comments allowed), keeping the first piece's escape mode.
const STRING_CONTINUATION =
  /[ \t\f\v]*(?:--[^\n]*)?\n(?:[ \t\n\f\v]|--[^\n]*\n)*'/y;
// set_config must name its setting with one plain literal, so the lexer can
// see that standard_conforming_strings keeps its default.
const PLAIN_SETTING = /\s*\(\s*'[A-Za-z0-9_.]*'\s*,/y;
// TRUNCATE is destructive everywhere except as a privilege (GRANT, REVOKE,
// privilege lists) or as a trigger event (BEFORE/AFTER ... OR TRUNCATE).
const BENIGN_BEFORE_TRUNCATE = /(?:\b(?:grant|revoke|for|before|after|or)|,)$/i;
const NAME_PART = String.raw`(?:"[^"]*"|[^\s",;()*.]+)`;
const ALTER_TABLE_TARGET = new RegExp(
  String.raw`^\s*(?:if\s+exists\s+)?(?:only\s*\(\s*${NAME_PART}(?:\s*\.\s*${NAME_PART})*\s*\)|(?:only\s+)?${NAME_PART}(?:\s*\.\s*${NAME_PART})*(?:\s*\*)?)`,
  'i'
);
// Within ALTER TABLE, a DROP removes a column unless it drops a constraint or
// its action starts with ALTER (ALTER [COLUMN] c DROP DEFAULT|NOT NULL|
// IDENTITY|EXPRESSION keeps the data).
const DROP_IN_ACTION = new RegExp(
  String.raw`\bdrop${NOT_IDENT}(?!\s*constraint${NOT_IDENT})`,
  'gi'
);

// A single-quoted literal is scanned as SQL when its statement is a DO block
// (at the top level or after a PL/pgSQL block keyword or label), an EXECUTE,
// a pg_cron job command, or a routine definition after AS. A trigger's
// EXECUTE FUNCTION|PROCEDURE arguments are data.
function isCodeString(head) {
  const statement = head.slice(head.lastIndexOf(';') + 1);
  if (
    /^\s*create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\b/i.test(
      statement
    )
  )
    return false;
  return (
    /(?:^|\b(?:begin|atomic|then|else|loop)\b|>>)\s*do\b/i.test(statement) ||
    /\bexecute\b/i.test(statement) ||
    /\bcron\s*\.\s*(?:schedule|schedule_in_database|alter_job)\b/i.test(
      statement
    ) ||
    (/\b(?:function|procedure)\b/i.test(statement) && /\bas\b/i.test(statement))
  );
}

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
//
// Constructs the lexer cannot classify with confidence refuse outright, so
// the migration goes to a reviewed manual apply: DO blocks, tagged or nested
// dollar quotes, U& escapes, and E'' strings with backslashes or continued
// pieces. `nested` marks a body inside another literal.
export function lexSql(source, nested = false, allCode = false) {
  const sql = source.replace(/\r\n?/g, '\n');
  // Turning standard_conforming_strings off changes how quotes end. Unicode
  // identifiers, pg_settings and computed set_config names could hide it.
  if (/standard_conforming_strings|\bpg_settings\b|[uU]&"/i.test(sql))
    throw new SqlScanError(
      'standard_conforming_strings, pg_settings or U&"..." is not supported'
    );
  for (const call of sql.matchAll(/\bset_config\b/gi)) {
    PLAIN_SETTING.lastIndex = call.index + call[0].length;
    if (!PLAIN_SETTING.test(sql))
      throw new SqlScanError('set_config needs a plain setting name');
  }
  let text = '';
  const bodies = [];
  let i = 0;
  while (i < sql.length) {
    const char = sql[i];
    // The previous token as lexed: a closed literal ends in a quote here.
    const prev = text.at(-1) ?? '';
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
      if (nested)
        throw new SqlScanError('nested dollar quote is not supported');
      if (tag.length > 2)
        throw new SqlScanError('tagged dollar quote is not supported');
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
        char === "'" &&
        /[eE]/.test(prev) &&
        !IDENT_CHAR.test(text.at(-2) ?? '');
      const unicode = prev === '&' && /[uU]/.test(text.at(-2) ?? '');
      let end = quotedEnd(sql, i, escapes);
      let continued = false;
      for (;;) {
        STRING_CONTINUATION.lastIndex = end + 1;
        if (char !== "'" || !STRING_CONTINUATION.test(sql)) break;
        continued = true;
        end = quotedEnd(sql, STRING_CONTINUATION.lastIndex - 1, escapes);
      }
      const head = escapes ? text.slice(0, -1) : text;
      const raw = sql.slice(i + 1, end);
      if (unicode) throw new SqlScanError('U& escape is not supported');
      if (escapes && (continued || raw.includes('\\')))
        throw new SqlScanError(
          "E'' string with backslash escapes or continuation is not supported"
        );
      if (char === "'" && (allCode || isCodeString(head))) {
        // Code is scanned as written, so a body whose text differs from its
        // source (escapes, Unicode escapes, joined pieces) refuses.
        if (unicode || continued || (escapes && /\\[^\\']/.test(raw)))
          throw new SqlScanError(
            'escaped or continued code string is not supported'
          );
        bodies.push({ text: unescapeLiteral(raw, escapes), offset: i + 1 });
      }
      text += char + blank(sql.slice(i + 1, end)) + char;
      i = end + 1;
    } else {
      text += char;
      i += 1;
    }
  }
  if (/(?:^|;|\b(?:begin|atomic|then|else|loop)\b|>>)\s*do\b/i.test(text))
    throw new SqlScanError('DO block is not supported');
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
        if (!/^\s*alter\b/i.test(action))
          for (const drop of action.matchAll(DROP_IN_ACTION))
            yield bodyAt + start + drop.index;
        start = j + 1;
      }
    }
  }
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

export function findDestructive(source, firstLine = 1, nested = false) {
  let lexed = lexSql(source, nested);
  // A body that runs EXECUTE may run any string it holds, such as a static
  // statement kept in a variable, so every literal in it is read as SQL.
  if (nested && /\bexecute\b/i.test(lexed.text))
    lexed = lexSql(source, nested, true);
  const { sql, text, bodies } = lexed;
  const findings = [];
  const add = (kind, index) =>
    findings.push({ kind, line: firstLine + lineAt(text, index) - 1 });
  for (const match of text.matchAll(/\bdrop\s+table\b/gi))
    add('drop-table', match.index);
  for (const match of text.matchAll(/\bdrop\s+schema\b/gi))
    add('drop-schema', match.index);
  for (const match of text.matchAll(/\btruncate\b/gi)) {
    let k = match.index;
    while (k > 0 && /\s/.test(text[k - 1])) k -= 1;
    if (!BENIGN_BEFORE_TRUNCATE.test(text.slice(Math.max(0, k - 16), k)))
      add('truncate', match.index);
  }
  for (const index of alterTableDrops(text)) add('drop-column', index);
  for (const body of bodies) {
    const line = firstLine + lineAt(sql, body.offset) - 1;
    try {
      findings.push(...findDestructive(body.text, line, true));
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      findings.push({ kind: `unreadable-body (${error.message})`, line });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

// entries: [{ status, mode, path }] from `git diff --raw`.
// readFile(path) returns the target content of an added file, as a Buffer of
// its blob bytes or as a string.
export function classifyPending(entries, readFile) {
  const refusals = [];
  const pending = [];
  const reviewed = [];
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
    const content = readFile(path);
    const bytes = Buffer.isBuffer(content)
      ? content
      : Buffer.from(content, 'utf8');
    pending.push(path);
    if (isReviewedException(path, bytes)) {
      reviewed.push(path);
      continue;
    }
    try {
      for (const { kind, line } of findDestructive(bytes.toString('utf8')))
        refusals.push(`${path}:${line}: ${kind}`);
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      refusals.push(`${path}: ${error.message}`);
    }
  }
  return { pending: pending.sort(), refusals, reviewed: reviewed.sort() };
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
  const gitBytes = (args) =>
    execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 });
  const git = (args) => gitBytes(args).toString('utf8');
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
  // Blob bytes, so a reviewed exception matches the file exactly as committed.
  const { pending, refusals, reviewed } = classifyPending(entries, (path) =>
    gitBytes(['cat-file', 'blob', `${target}:${path}`])
  );
  const summary = [
    `Pending production migration SQL ${base.slice(0, 12)}..${target.slice(0, 12)}: ${pending.length}`,
    ...pending.map(
      (path) =>
        `- ${path}${reviewed.includes(path) ? ' (reviewed exception, not scanned)' : ''}`
    ),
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
