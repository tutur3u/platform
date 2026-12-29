import assert from 'node:assert/strict';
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

export function requireMigrationTree({ source, gh }) {
  const tree = migrationTree(source, gh);
  const marker = productionMarker(gh);
  if (marker.sha !== source) {
    assert.equal(
      migrationTree(marker.sha, gh),
      tree,
      'Pinned source migrations differ from the confirmed production marker'
    );
  }
  return tree;
}
