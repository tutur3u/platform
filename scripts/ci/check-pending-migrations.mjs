// Run from apps/database after linking the production project under the lease.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { parseLedger } from './production-migration-only.mjs';

const { BASE_SHA, GITHUB_SHA, EXPECTED_PENDING_VERSIONS } = process.env;
const directory = 'supabase/migrations';
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function version(name) {
  const match = /^(\d{14})_.+\.sql$/u.exec(name);
  if (!match) throw new Error('Unexpected migration file');
  return match[1];
}

try {
  const expected = JSON.parse(EXPECTED_PENDING_VERSIONS);
  if (
    !Array.isArray(expected) ||
    !expected.length ||
    expected.some((v) => typeof v !== 'string' || !/^\d{14}$/u.test(v)) ||
    ![BASE_SHA, GITHUB_SHA].every((sha) => /^[a-f0-9]{40}$/u.test(sha)) ||
    git('rev-parse', 'HEAD').trim() !== GITHUB_SHA
  ) {
    throw new Error('Invalid dispatch');
  }
  const catalog = readdirSync(directory, { withFileTypes: true })
    .map((file) => {
      if (!file.isFile()) throw new Error('Unexpected migration entry');
      return version(file.name);
    })
    .sort();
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
  const listing = readFileSync(0, 'utf8').replace(
    /^Connecting to remote database\.\.\.\s*/u,
    ''
  );
  const { pending, remote } = parseLedger(listing, catalog);
  if (
    !remote.length ||
    JSON.stringify(expected) !== JSON.stringify(added) ||
    JSON.stringify(expected) !== JSON.stringify(pending)
  ) {
    throw new Error('Pending range differs');
  }
} catch {
  console.error(
    'Cannot confirm the exact approved migrations against Git and production.'
  );
  process.exitCode = 1;
}
