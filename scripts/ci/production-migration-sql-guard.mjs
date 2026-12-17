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

// entries: [{ status, mode, path }] from `git diff --raw`.
// readFile(path) returns the target content of an added file. The pending
// files are classified together: a statement in one can change what a
// statement in another does. earlier(name) returns the definitions of a
// routine in the migrations already applied (see earlierRoutines). `notices`
// names what a reviewer should read, which does not refuse: also each refusal
// that `exceptions` (see REVIEWED_EXCEPTIONS) admits. `hashes` names the
// sha256 of each refused file that an exception could name.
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
      const sha256 = createHash('sha256').update(source).digest('hex');
      slots.push({ path, sha256, inspection: inspectMigrationSql(source) });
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
  const inspections = read.map((slot) => slot.inspection);
  const own = pendingFindings(inspections, earlier);
  const exception = (slot) =>
    exceptions.find(
      ({ path, sha256 }) => path === slot.path && sha256 === slot.sha256
    );
  const reviewed = read.filter(exception).map((slot) => slot.inspection);
  const callees = calleeFindings(inspections, earlier, reviewed);
  const told = (slot, list) =>
    list.map(({ kind, line }) => `${slot.path}:${line}: ${kind}`);
  const refusals = [];
  const notices = [];
  const hashes = [];
  for (const slot of slots) {
    if (Array.isArray(slot)) {
      refusals.push(...slot);
      continue;
    }
    const i = read.indexOf(slot);
    const found = told(slot, [...own[i], ...callees[i].findings]);
    const entry = exception(slot);
    // What the file holds read alone, which the review admitted.
    const admitted = entry
      ? told(slot, [
          ...pendingFindings([slot.inspection], earlier)[0],
          ...calleeFindings([slot.inspection], earlier)[0].findings,
        ])
      : [];
    const refused = found.filter((text) => !admitted.includes(text));
    refusals.push(...refused);
    if (refused.length > 0) hashes.push(`${slot.path}: sha256 ${slot.sha256}`);
    if (entry)
      notices.push(
        ...admitted.map((text) => `${text}; admitted: ${entry.reason}`)
      );
    notices.push(...told(slot, callees[i].notices));
  }
  return { pending: pending.sort(), refusals, notices, hashes };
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
  'A pass is not proof that these migrations are safe. The guard refuses the destructive SQL it recognises. It does not follow a value through a variable, a SELECT INTO or a routine parameter, and it does not read what triggers, defaults, policies and views already in place run. It admits a DELETE, or a loop that changes the rows a query returns, in a routine that is only stored, and, with a notice, in one that a pg_cron command later runs on its schedule. It does not detect a condition that matches every row, or an UPDATE or upsert that overwrites every row outside such a loop. It admits this block, which deletes every row of public.users:',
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
export function report(range, { pending, refusals, notices, hashes }) {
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
    if (hashes.length > 0)
      log.push(
        'If a reviewer who did not write a migration reads it and finds it safe, admit that exact file with an entry { path, sha256, reason } in REVIEWED_EXCEPTIONS (scripts/ci/production-migration-sql-exceptions.mjs). Any edit to the file voids the entry:',
        ...hashes.map((text) => `- ${text}`)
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
      .filter((path) => path.endsWith('.sql'))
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
