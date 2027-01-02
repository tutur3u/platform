import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  productionMigrationQueries,
  REPOSITORY,
  SHA,
} from './meet-release-gates.mjs';

const repo = `repos/${REPOSITORY}`;
const api = `https://api.github.com/${repo}`;
const parent = 'apps/database/supabase';

function productionMarker(gh) {
  const queries = productionMigrationQueries();
  let step = queries.next();
  while (!step.done) {
    assert(
      step.value.startsWith(`${api}/`),
      'Unexpected migration evidence URL'
    );
    const path = step.value.slice('https://api.github.com/'.length);
    step = queries.next(gh(['api', path]));
  }
  return step.value;
}

// Read the directory entry, not the files below it. The Git tree ID covers
// all migrations, even when their count exceeds the Contents API page limit.
function migrationTree(sha, gh) {
  assert.match(sha, SHA);
  const entries = gh(['api', `${repo}/contents/${parent}?ref=${sha}`]);
  assert(
    Array.isArray(entries) && entries.length < 1000,
    'Incomplete Supabase directory'
  );
  const matches = entries.filter((entry) => entry?.name === 'migrations');
  const [tree] = matches;
  assert(
    matches.length === 1 &&
      tree.type === 'dir' &&
      tree.path === `${parent}/migrations` &&
      tree.url === `${api}/contents/${parent}/migrations?ref=${sha}` &&
      tree.git_url === `${api}/git/trees/${tree.sha}`,
    'Unproven migration directory'
  );
  assert.match(tree.sha, SHA);
  return tree.sha;
}

const objectId = (type, bytes) =>
  createHash('sha1')
    .update(`${type} ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
const fileName = /^(\d{14})_[a-z0-9_]+\.sql$/u;

// Every file of one migration tree as name and blob. Rebuilding the tree ID from
// the answer proves that no file is missing, added or changed in it.
function migrationFiles(tree, gh) {
  const answer = gh(['api', `${repo}/git/trees/${tree}`]);
  assert(
    answer?.sha === tree &&
      answer.truncated === false &&
      Array.isArray(answer.tree) &&
      answer.tree.length > 0,
    'Incomplete migration tree'
  );
  const files = new Map();
  const rows = answer.tree.map(({ path, mode, type, sha }) => {
    assert(
      typeof path === 'string' &&
        /^\d{14}_[^/\0]+$/u.test(path) &&
        mode === '100644' &&
        type === 'blob' &&
        SHA.test(sha),
      'Unexpected migration entry'
    );
    files.set(path, sha);
    return Buffer.concat([
      Buffer.from(`${mode} ${path}\0`),
      Buffer.from(sha, 'hex'),
    ]);
  });
  assert.equal(
    objectId('tree', Buffer.concat(rows)),
    tree,
    'Incomplete migration tree'
  );
  return files;
}

// The list sits beside this module, so it always comes from the commit of the
// running workflow and never from the source that is being released.
export const readPendingMigrations = () =>
  JSON.parse(
    readFileSync(new URL('web-pending-migrations.json', import.meta.url))
  );

export function pendingByName(list) {
  assert(Array.isArray(list), 'Invalid pending migration list');
  const entries = new Map();
  for (const entry of list) {
    assert.deepEqual(
      Object.keys(entry ?? {}).sort(),
      ['blob', 'path', 'reason', 'sha256'],
      'Invalid pending migration'
    );
    const name = String(entry.path).slice(`${parent}/migrations/`.length);
    assert(
      fileName.test(name) &&
        entry.path === `${parent}/migrations/${name}` &&
        SHA.test(entry.blob) &&
        /^[0-9a-f]{64}$/u.test(entry.sha256) &&
        typeof entry.reason === 'string' &&
        entry.reason.trim().length > 0 &&
        !entries.has(name),
      'Invalid pending migration'
    );
    entries.set(name, entry);
  }
  return entries;
}

// The website may go out before a listed migration runs in production. All
// confirmed migrations stay byte for byte, and only newer listed ones may follow.
function requirePendingMigrations({ tree, confirmed, gh, pending }) {
  const before = migrationFiles(confirmed, gh);
  const after = migrationFiles(tree, gh);
  for (const [name, blob] of before)
    assert.equal(after.get(name), blob, `Confirmed migration differs: ${name}`);
  const newest = [...before.keys()].map((name) => name.slice(0, 14)).sort();
  const entries = pendingByName(pending());
  for (const [name, blob] of after) {
    if (before.has(name)) continue;
    const entry = entries.get(name);
    assert(
      entry?.blob === blob && name.slice(0, 14) > newest.at(-1),
      `Migration is not applied and not listed: ${name}`
    );
    const answer = gh(['api', `${repo}/git/blobs/${blob}`]);
    assert(
      answer?.sha === blob &&
        answer.encoding === 'base64' &&
        typeof answer.content === 'string',
      'Incomplete migration file'
    );
    const bytes = Buffer.from(answer.content, 'base64');
    assert(
      bytes.length === answer.size &&
        objectId('blob', bytes) === blob &&
        createHash('sha256').update(bytes).digest('hex') === entry.sha256,
      `Listed migration has other content: ${name}`
    );
  }
}

export function requireMigrationTree({
  app,
  source,
  gh,
  pending = readPendingMigrations,
}) {
  const tree = migrationTree(source, gh);
  const marker = productionMarker(gh);
  if (marker.sha === source) return tree;
  const confirmed = migrationTree(marker.sha, gh);
  if (confirmed === tree) return tree;
  assert.equal(
    app,
    'web',
    'Pinned source migrations differ from the confirmed production marker'
  );
  requirePendingMigrations({ tree, confirmed, gh, pending });
  return tree;
}
