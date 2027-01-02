// Run from apps/database after linking the production project. The phases before
// and after enclose a write under the lease. The phase record only proves that
// the newest migration production applied can be read back and matches main.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { parseLedger } from './production-migration-only.mjs';

const { BASE_SHA, GITHUB_SHA, EXPECTED_PENDING_VERSIONS } = process.env;
const directory = 'supabase/migrations';
/** A refusal whose reason is safe to print. */
class Refusal extends Error {}
const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

function version(name) {
  const match = /^(\d{14})_.+\.sql$/u.exec(name);
  if (!match) throw new Error('Unexpected migration file');
  return match[1];
}

/** What production itself recorded when it applied these versions. */
function readRecord(versions) {
  const sql = `select json_agg(json_build_object('version', version, 'name', name, 'statements', statements) order by version)::text as record from supabase_migrations.schema_migrations where version in (${versions.map((v) => `'${v}'`).join(', ')})`;
  const rows = JSON.parse(
    execFileSync(
      'supabase',
      [
        ...['db', 'query', '--read-only', '--remote'],
        ...['--agent', 'no', '--output-format', 'json', sql],
      ],
      {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'inherit'],
        timeout: 120_000,
      }
    )
  );
  return JSON.parse(rows[0].record);
}

/**
 * The CLI records a file as its statements in order, without the semicolons and
 * white space between them. Everything else, comments included, must be the same.
 */
function hasStatements(source, statements) {
  if (!Array.isArray(statements) || !statements.length) return false;
  let rest = source;
  for (const [index, statement] of statements.entries()) {
    const gap = /^[\s;]*/u.exec(rest)[0];
    if (index > 0 && !gap.includes(';')) return false;
    rest = rest.slice(gap.length);
    if (typeof statement !== 'string' || !statement) return false;
    if (!rest.startsWith(statement)) return false;
    rest = rest.slice(statement.length);
  }
  return /^[\s;]*$/u.test(rest);
}

/**
 * After a run that stopped halfway, the files before the stop are in production
 * while the marker still points before them. They count as applied only when
 * production's own record holds the number, name and content they have on main.
 * It cannot show whether someone changed the database by hand since.
 */
function requireApplied(versions, files) {
  let record;
  try {
    record = readRecord(versions);
  } catch {
    throw new Refusal('Cannot read the applied migrations from production.');
  }
  if (
    !Array.isArray(record) ||
    JSON.stringify(record.map((row) => row.version)) !==
      JSON.stringify(versions)
  ) {
    throw new Refusal('Production does not record the applied migrations.');
  }
  for (const row of record) {
    const file = files.get(row.version);
    if (row.name !== file.name || !hasStatements(file.source, row.statements)) {
      throw new Refusal(
        `Migration ${row.version} on main differs from the one production applied.`
      );
    }
  }
  console.log(`Already applied in production: ${versions.join(', ')}`);
}

function addedVersions() {
  const changes = git(
    'diff',
    '--relative',
    '--no-renames',
    '--name-status',
    '-z',
    BASE_SHA,
    GITHUB_SHA,
    '--',
    directory
  ).split('\0');
  const added = [];
  for (let i = 0; i < changes.length - 1; i += 2) {
    if (changes[i] !== 'A' || !changes[i + 1].startsWith(directory + '/')) {
      throw new Error('Expected only new migrations');
    }
    added.push(version(changes[i + 1].slice(directory.length + 1)));
  }
  return added;
}

/** The approved list, the files added since the marker and production agree. */
function requireRange(phase, { catalog, files, pending, remote }) {
  const expected = JSON.parse(EXPECTED_PENDING_VERSIONS);
  if (
    !Array.isArray(expected) ||
    !expected.length ||
    expected.some((v) => typeof v !== 'string' || !/^\d{14}$/u.test(v)) ||
    ![BASE_SHA, GITHUB_SHA].every((sha) => /^[a-f0-9]{40}$/u.test(sha))
  ) {
    throw new Error('Invalid dispatch');
  }
  const added = addedVersions();
  // Only the first files of the range can be applied already, without a gap.
  const applied = added.slice(0, Math.max(added.length - pending.length, 0));
  if (
    JSON.stringify(expected) !== JSON.stringify(added) ||
    (phase === 'before'
      ? JSON.stringify([...applied, ...pending]) !== JSON.stringify(added)
      : pending.length !== 0 || remote.length !== catalog.length)
  ) {
    throw new Error('Pending range differs');
  }
  if (phase === 'before' && applied.length) requireApplied(applied, files);
}

try {
  const phase = process.argv[2];
  if (!['before', 'after', 'record'].includes(phase)) {
    throw new Error('Invalid phase');
  }
  if (git('rev-parse', 'HEAD').trim() !== GITHUB_SHA) {
    throw new Error('Invalid dispatch');
  }
  const tracked = new Map();
  for (const row of git('ls-tree', '-rz', GITHUB_SHA, '--', directory)
    .split('\0')
    .filter(Boolean)) {
    const match =
      /^100644 blob ([a-f0-9]{40})\tsupabase\/migrations\/([^/]+)$/u.exec(row);
    if (!match) throw new Error('Unexpected catalog entry');
    tracked.set(match[2], match[1]);
  }
  const files = new Map();
  const catalog = readdirSync(directory, { withFileTypes: true })
    .map((file) => {
      if (!file.isFile()) throw new Error('Unexpected migration entry');
      const bytes = readFileSync(directory + '/' + file.name);
      const blob = createHash('sha1')
        .update('blob ' + bytes.length + '\0')
        .update(bytes)
        .digest('hex');
      if (tracked.get(file.name) !== blob) throw new Error('Changed migration');
      tracked.delete(file.name);
      files.set(version(file.name), {
        name: file.name.slice(15, -'.sql'.length),
        source: bytes.toString('utf8'),
      });
      return version(file.name);
    })
    .sort();
  if (tracked.size) throw new Error('Missing migration');
  const listing = readFileSync(0, 'utf8').replace(
    /^Connecting to remote database\.\.\.\s*/u,
    ''
  );
  const { pending, remote } = parseLedger(listing, catalog);
  if (!remote.length) throw new Error('Empty production record');
  if (phase === 'record') requireApplied([remote.at(-1)], files);
  else requireRange(phase, { catalog, files, pending, remote });
} catch (error) {
  if (error instanceof Refusal) console.error(error.message);
  console.error(
    'Cannot confirm the exact approved migrations against Git and production.'
  );
  process.exitCode = 1;
}
