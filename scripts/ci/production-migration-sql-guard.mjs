#!/usr/bin/env node
// Classifies the migration SQL pending between the last production migration
// marker and the target. Automatic production application admits only newly
// added, timestamped migration files without destructive top-level statements.
// Edited, deleted or renamed migrations, unexpected files and destructive
// statements refuse, so they go through a reviewed manual path with a backup.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

export const MIGRATIONS_DIR = 'apps/database/supabase/migrations';
const MIGRATION_FILE =
  /^apps\/database\/supabase\/migrations\/\d{14}_[a-z0-9_]+\.sql$/;
const SHA = /^[0-9a-f]{40}$/;

// Statement-level destructive forms. A statement may start a line or follow a
// semicolon; DROP COLUMN is matched anywhere because it lives inside ALTER TABLE.
const DESTRUCTIVE = [
  { kind: 'drop-table', pattern: /(^|;)\s*drop\s+table\b/i },
  { kind: 'drop-schema', pattern: /(^|;)\s*drop\s+schema\b/i },
  { kind: 'truncate', pattern: /(^|;)\s*truncate\b/i },
  { kind: 'drop-column', pattern: /\bdrop\s+column\b/i },
];

export function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
    } else if (sql.startsWith('/*', i)) {
      const end = sql.indexOf('*/', i + 2);
      const block = end === -1 ? sql.slice(i) : sql.slice(i, end + 2);
      out += block.replace(/[^\n]/g, ' ');
      i = end === -1 ? sql.length : end + 2;
    } else {
      out += sql[i];
      i += 1;
    }
  }
  return out;
}

export function findDestructive(sql) {
  const findings = [];
  const lines = stripSqlComments(sql).split('\n');
  lines.forEach((line, index) => {
    for (const { kind, pattern } of DESTRUCTIVE) {
      if (pattern.test(line)) findings.push({ kind, line: index + 1 });
    }
  });
  return findings;
}

// entries: [{ status, path }] from `git diff --name-status`.
// readFile(path) returns the target content of an added file.
export function classifyPending(entries, readFile) {
  const refusals = [];
  const pending = [];
  for (const { status, path } of entries) {
    if (status !== 'A') {
      refusals.push(
        `${path}: status ${status}; applied migrations are never edited, deleted or renamed`
      );
      continue;
    }
    if (!MIGRATION_FILE.test(path)) {
      refusals.push(`${path}: not a timestamped migration SQL file`);
      continue;
    }
    const findings = findDestructive(readFile(path));
    for (const { kind, line } of findings)
      refusals.push(`${path}:${line}: ${kind}`);
    pending.push(path);
  }
  return { pending: pending.sort(), refusals };
}

export function parseNameStatus(raw) {
  const fields = raw.split('\0');
  if (fields.at(-1) === '') fields.pop();
  const entries = [];
  for (let i = 0; i < fields.length; i += 2) {
    const status = fields[i];
    const path = fields[i + 1];
    if (!status || path === undefined) throw new Error('malformed-name-status');
    entries.push({ status, path });
  }
  return entries;
}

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
  const entries = parseNameStatus(
    git([
      'diff',
      '--name-status',
      '-z',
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
    for (const refusal of refusals) console.log(`::error::${refusal}`);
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

if (import.meta.url === `file://${process.argv[1]}`) main();
