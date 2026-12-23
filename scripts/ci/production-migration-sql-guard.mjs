#!/usr/bin/env node
// Classifies the migration SQL pending between the last production migration
// marker and the target. Automatic production application admits only newly
// added, regular, timestamped migration files whose every statement, read
// from PostgreSQL's own parse tree, is of an admitted kind. Edited, deleted or
// renamed migrations, symlinks, unexpected files, SQL that cannot be read as
// written, destructive statements and statements of any other kind refuse, so
// they go through a reviewed manual path with a verified backup.
// Classification: production-migration-sql-classify.mjs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import {
  calleeFindings,
  earlierRoutines,
} from './production-migration-sql-callees.mjs';
import {
  classifyMigrationSql,
  inspectMigrationSql,
  pendingFindings,
  SqlScanError,
} from './production-migration-sql-classify.mjs';
import { REVIEWED_EXCEPTIONS } from './production-migration-sql-exceptions.mjs';
import { readPlpgsql } from './production-migration-sql-plpgsql.mjs';
import { exact, optionReader } from './production-migration-sql-rules.mjs';
import {
  charOffset,
  dollarQuote,
  leadingTrivia,
  lineOf,
  readSql,
} from './production-migration-sql-text.mjs';

export { SqlScanError };
export const findDestructive = classifyMigrationSql;

export const MIGRATIONS_DIR = 'apps/database/supabase/migrations';
const MIGRATION_FILE =
  /^apps\/database\/supabase\/migrations\/\d{14}_[a-z0-9_]+\.sql$/;
const SHA = /^[0-9a-f]{40}$/;
const REGULAR_FILE_MODE = '100644';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// The CLI sends the file's bytes; text that is not UTF-8 cannot be read the
// same way here.
export function decodeMigration(bytes) {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new SqlScanError('migration is not valid UTF-8');
  }
}

const CHANGES = { DeleteStmt: 'DELETE', UpdateStmt: 'UPDATE' };

// What parse tree `tree` holds: the kinds of its changes, the columns or
// variables it names, the parameters it reads and its DO statements.
function contents(tree) {
  const found = { kinds: new Set(), columns: [], params: [], blocks: [] };
  JSON.stringify(tree, (key, value) => {
    if (CHANGES[key]) found.kinds.add(CHANGES[key]);
    if (key === 'ColumnRef') found.columns.push(exact(value.fields));
    if (key === 'ParamRef') found.params.push(value.number);
    if (key === 'DoStmt') found.blocks.push(value);
    return value;
  });
  return found;
}

// [{ kind, line }] for each DELETE or UPDATE that reads a variable in DO
// statement `stmt`, which starts on `line` with `text`, or in a DO block it
// runs. The guard does not follow a variable's value, so it says where one
// is read. This only informs: SQL it cannot read, inspectMigrationSql
// refuses.
function blockChanges(stmt, text, line) {
  const source = optionReader(stmt.args)?.('as').arg?.String?.sval;
  if (source === undefined) return [];
  const changes = [];
  const nested = [];
  let variables = new Set();
  let using = null;
  const reads = (columns) =>
    columns
      .filter(([first]) => variables.has(first))
      .map((fields) => fields.filter(Boolean).join('.'));
  // Takes the place of the classifier, which readPlpgsql hands each SQL text
  // of the body in turn: the text of a constant EXECUTE, one level deeper,
  // then the expressions its USING passes.
  const reader = {
    variables,
    loops: [],
    add() {},
    withVariables(names, read) {
      variables = new Set(names);
      read();
    },
    sqlText(sql, at, level) {
      let tree;
      try {
        tree = readSql(sql);
      } catch (error) {
        if (!(error instanceof SqlScanError)) throw error;
        return;
      }
      const { kinds, columns, params, blocks } = contents(tree);
      if (using) {
        using.passed += 1;
        if (using.params.includes(using.passed))
          for (const name of reads(columns)) using.names.add(name);
      }
      for (const block of blocks) nested.push(...blockChanges(block, sql, at));
      if (kinds.size === 0) return;
      // Executed text sees no variable of the block but what USING passes.
      const names = new Set(level > 0 ? [] : reads(columns));
      using = level > 0 ? { names, params, passed: 0 } : null;
      changes.push({ line: at, kinds: [...kinds], names });
    },
  };
  const index = text.indexOf(source);
  readPlpgsql(
    reader,
    (body) =>
      `CREATE FUNCTION pg_temp.guard_do() RETURNS void LANGUAGE plpgsql AS ${dollarQuote(body)}`,
    source,
    index === -1 ? line : line + lineOf(text, index) - 1,
    0
  );
  const told = changes
    .filter(({ names }) => names.size > 0)
    .map(({ line: at, kinds, names }) => ({
      kind: `${kinds.join(' and ')} in the DO block on line ${line} reads ${names.size > 1 ? 'variables' : 'variable'} ${[...names].join(', ')}`,
      line: at,
    }));
  return [...told, ...nested];
}

// The changes blockChanges finds in the DO blocks of migration `source`.
function variableChanges(source) {
  if (!/\bdo\b/iu.test(source)) return [];
  return (readSql(source).stmts ?? []).flatMap(({ stmt, stmt_location }) => {
    if (!stmt.DoStmt) return [];
    const start = charOffset(source, stmt_location ?? 0);
    const first = start + leadingTrivia(source.slice(start));
    return blockChanges(
      stmt.DoStmt,
      source.slice(first),
      lineOf(source, first)
    );
  });
}

const hash = (text) => createHash('sha256').update(text).digest('hex');

// entries: [{ status, mode, path }] from `git diff --raw`.
// readFile(path) returns the target content of an added file. The pending
// files are classified together: a statement in one can change what a
// statement in another does. earlier(name) returns the definitions of a
// routine in the migrations already applied (see earlierRoutines). `notices`
// names what a reviewer should read, which does not refuse: also each refusal
// that `exceptions` (see REVIEWED_EXCEPTIONS) admits, and each change in a DO
// block that reads a variable (see blockChanges). `reviewable` holds, for
// each refused file, the { path, sha256, context, refusals } of one.
export function classifyPending(
  entries,
  readFile,
  earlier = () => [],
  exceptions = REVIEWED_EXCEPTIONS
) {
  // One entry per diff entry: its refusals, or the file read for them.
  const slots = [];
  const pending = [];
  for (const { status, mode, path } of entries) {
    if (status !== 'A') {
      slots.push([
        `${path}: status ${status}; applied migrations are never edited, deleted or renamed`,
      ]);
      continue;
    }
    if (mode !== REGULAR_FILE_MODE) {
      slots.push([`${path}: mode ${mode} is not a regular file`]);
      continue;
    }
    if (!MIGRATION_FILE.test(path)) {
      slots.push([`${path}: not a timestamped migration SQL file`]);
      continue;
    }
    try {
      const source = readFile(path);
      const sha256 = hash(source);
      const inspection = inspectMigrationSql(source);
      inspection.file = path.split('/').at(-1);
      const changes = variableChanges(source);
      slots.push({ path, sha256, inspection, changes });
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      slots.push([`${path}: ${error.message}`]);
    }
    pending.push(path);
  }
  // In the order they apply: timestamped names sort by their version.
  const read = slots
    .filter((slot) => !Array.isArray(slot))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  // The sha256 of every other migration than the file of `slot`, applied or
  // pending.
  const contextOf = (slot) => {
    const others = [
      ...(earlier.files?.() ?? []),
      ...read.filter((item) => item !== slot),
    ]
      .map(({ path, source, sha256 = hash(source) }) => `${path} ${sha256}\n`)
      .sort();
    return hash(others.join(''));
  };
  const inspections = read.map((slot) => slot.inspection);
  const joint = pendingFindings(inspections, earlier);
  const exception = (slot) =>
    exceptions.find(
      ({ path, sha256, context }) =>
        path === slot.path &&
        sha256 === slot.sha256 &&
        context === contextOf(slot)
    );
  const reviewed = read.filter(exception).map((slot) => slot.inspection);
  const callees = calleeFindings(inspections, earlier, reviewed);
  const told = (slot, list) =>
    list.map(({ kind, line }) => `${slot.path}:${line}: ${kind}`);
  const refusals = [];
  const notices = [];
  const reviewable = [];
  for (const slot of slots) {
    if (Array.isArray(slot)) {
      refusals.push(...slot);
      continue;
    }
    const i = read.indexOf(slot);
    const found = told(slot, [...joint[i], ...callees[i].findings]);
    const entry = exception(slot);
    const admits = (text) => Boolean(entry?.refusals.includes(text));
    const refused = found.filter((text) => !admits(text));
    refusals.push(...refused);
    const { path, sha256 } = slot;
    if (refused.length > 0)
      reviewable.push({
        path,
        sha256,
        context: contextOf(slot),
        refusals: found,
      });
    for (const text of found.filter(admits))
      notices.push(`${text}; admitted: ${entry.reason}`);
    notices.push(...told(slot, [...slot.changes, ...callees[i].notices]));
  }
  return { pending: pending.sort(), refusals, notices, reviewable };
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

// Printed when the guard admits pending SQL.
export const LIMITS = [
  'A pass is not proof that these migrations are safe. The guard refuses the destructive SQL it recognises. It does not follow a value through a variable, a SELECT INTO, a routine parameter or what a routine returns, and it does not read what triggers, defaults, policies and views already in place run. It admits a DELETE, or a loop that changes the rows a query returns, in a routine that is only stored, and, with a notice, in a pg_cron command or a routine it later runs on its schedule. It does not detect a condition that matches every row, a loop without a query that deletes every row in batches or one by one, an UPDATE that overwrites every row outside such a loop, or an upsert (INSERT ... ON CONFLICT DO UPDATE) that does, in a loop or not. It admits this block, which deletes every row of public.users:',
  '  CREATE TABLE public.e (u int);',
  '  DO $$ DECLARE r record; v int; BEGIN',
  '    FOR r IN SELECT id FROM public.users EXCEPT SELECT u FROM public.e LOOP',
  '      v := r.id; DELETE FROM public.users WHERE id = v;',
  '    END LOOP; END $$;',
  'Review what each migration deletes and updates before you rely on this result.',
];

const annotation = (text) =>
  text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

// What the guard prints for a range named `range` and adds to the job
// summary, as lines, given what classifyPending returned for it.
export function report(range, { pending, refusals, notices, reviewable }) {
  const listed = [
    `Pending production migration SQL ${range}: ${pending.length}`,
    ...pending.map((path) => `- ${path}`),
  ];
  const log = [
    ...listed,
    ...notices.map((notice) => `::notice::${annotation(notice)}`),
    ...refusals.map((refusal) => `::error::${annotation(refusal)}`),
  ];
  const summary = [...listed, ...notices.map((notice) => `- Note: ${notice}`)];
  if (refusals.length > 0) {
    log.push(
      '::error::Automatic production migration refused. Apply destructive or edited migrations only through a reviewed manual path with a verified backup.'
    );
    if (reviewable.length > 0)
      log.push(
        'If a reviewer who did not write a migration reads it and finds each refusal below safe, admit those with this entry and a `reason` in REVIEWED_EXCEPTIONS (scripts/ci/production-migration-sql-exceptions.mjs). It admits no other refusal, and any change to the file or to another migration, applied or pending, voids it:',
        ...reviewable.map((entry) => JSON.stringify(entry))
      );
  } else if (pending.length > 0) {
    const [lead, ...rest] = LIMITS;
    log.push(...LIMITS);
    summary.push('', lead, '```sql', ...rest.slice(0, -1), '```', rest.at(-1));
  }
  return { log, summary };
}

// Parses `git cat-file --batch` output for the blobs of `paths`, in order.
export function parseBatch(bytes, paths) {
  let at = 0;
  return paths.map((path) => {
    const end = bytes.indexOf(0x0a, at);
    const size = /^[0-9a-f]+ blob (\d+)$/u.exec(
      bytes.toString('utf8', at, end)
    )?.[1];
    if (size === undefined) throw new Error('malformed-cat-file-batch');
    const start = end + 1;
    at = start + Number(size) + 1;
    return { path, source: bytes.toString('utf8', start, at - 1) };
  });
}

// Applied migrations are read whatever their name: some predate the pattern.
export const appliedMigration = (path) => path.endsWith('.sql');

function main() {
  const { BASE_SHA: base, TARGET_SHA: target } = process.env;
  if (!SHA.test(base ?? '') || !SHA.test(target ?? ''))
    throw new Error('BASE_SHA and TARGET_SHA must be full commit SHAs');
  const gitBytes = (args, input) =>
    execFileSync('git', args, { input, maxBuffer: 256 * 1024 * 1024 });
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
  // The migrations already applied, read only when a pending one runs a
  // routine.
  const earlier = earlierRoutines(() => {
    const paths = git([
      'ls-tree',
      '-r',
      '-z',
      '--name-only',
      base,
      '--',
      MIGRATIONS_DIR,
    ])
      .split('\0')
      .filter(appliedMigration)
      .sort();
    const wanted = paths.map((path) => `${base}:${path}\n`).join('');
    return parseBatch(gitBytes(['cat-file', '--batch'], wanted), paths);
  });
  const result = classifyPending(
    entries,
    (path) => decodeMigration(gitBytes(['show', `${target}:${path}`])),
    earlier
  );
  const { log, summary } = report(
    `${base.slice(0, 12)}..${target.slice(0, 12)}`,
    result
  );
  console.log(log.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
  if (result.refusals.length > 0) {
    process.exitCode = 1;
    return;
  }
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `has_migrations=${result.pending.length > 0}\n`
    );
}

if (import.meta.main) main();
