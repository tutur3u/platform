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
  classifyMigrationSql,
  inspectMigrationSql,
  pendingFindings,
  SqlScanError,
} from './production-migration-sql-classify.mjs';

export { SqlScanError };
export const findDestructive = classifyMigrationSql;

export const MIGRATIONS_DIR = 'apps/database/supabase/migrations';
const MIGRATION_FILE =
  /^apps\/database\/supabase\/migrations\/\d{14}_[a-z0-9_]+\.sql$/;
const SHA = /^[0-9a-f]{40}$/;
const REGULAR_FILE_MODE = '100644';
// Added migrations the guard refuses but an independent SQL review admitted,
// each as one exact path and the sha256 of its exact git blob bytes. Any other
// path, and any byte change to a listed file, is classified as usual.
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
// readFile(path) returns the target content of an added file, as a Buffer of
// its blob bytes or as a string. The pending files are classified together:
// a statement in one can change what a statement in another does. A reviewed
// exception drops the findings its file has alone, which its review covers;
// the file is still read beside the others.
export function classifyPending(entries, readFile) {
  // One entry per diff entry: its refusals, or the file read for them.
  const slots = [];
  const pending = [];
  const reviewed = [];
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
    const content = readFile(path);
    const bytes = Buffer.from(content);
    pending.push(path);
    if (isReviewedException(path, bytes)) reviewed.push(path);
    try {
      slots.push({ path, inspection: inspectMigrationSql(decodeMigration(bytes)) });
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      if (!reviewed.includes(path)) slots.push([`${path}: ${error.message}`]);
    }
  }
  // In the order they apply: timestamped names sort by their version.
  const read = slots
    .filter((slot) => !Array.isArray(slot))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const findings = pendingFindings(read.map((slot) => slot.inspection));
  const refusals = slots.flatMap((slot) => {
    if (Array.isArray(slot)) return slot;
    const text = ({ kind, line }) => `${slot.path}:${line}: ${kind}`;
    const found = findings[read.indexOf(slot)].map(text);
    if (!reviewed.includes(slot.path)) return found;
    const alone = pendingFindings([slot.inspection])[0].map(text);
    return found.filter((finding) => !alone.includes(finding));
  });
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
