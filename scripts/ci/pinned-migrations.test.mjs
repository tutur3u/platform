import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { productionMigrationMarker } from './meet-release-gates.mjs';
import {
  API,
  github,
  marker,
  MARKER_RUN,
} from './meet-release-gates-fixture.mjs';
import {
  pendingByName,
  readPendingMigrations,
  requireMigrationTree,
} from './pinned-migrations.mjs';

const source = 'a'.repeat(40);
const applied = 'b'.repeat(40);
const tree = 'c'.repeat(40);
const directory = `${API}/contents/apps/database/supabase`;
const entry = (sha, id = tree) => ({
  type: 'dir',
  name: 'migrations',
  path: 'apps/database/supabase/migrations',
  sha: id,
  url: `${directory}/migrations?ref=${sha}`,
  git_url: `${API}/git/trees/${id}`,
});

// Feed the synchronous publisher the same GitHub records as Meet. Collect
// fixture data independently of the publisher's choice of marker and URLs.
async function fixture(markers = [marker(applied)]) {
  const { readJson } = github({ markers });
  const responses = new Map();
  const requests = [];
  const load = async (path) => {
    const url = `${API}/${path}`;
    responses.set(url, await readJson(url));
  };
  await load('deployments?environment=supabase-production&per_page=100');
  for (const index of markers.keys()) {
    await load(`deployments/${100 + index}/statuses`);
    await load(`actions/runs/${MARKER_RUN + index}`);
    await load(
      `actions/runs/${MARKER_RUN + index}/attempts/1/jobs?per_page=100`
    );
  }
  for (const sha of [source, applied])
    responses.set(`${directory}?ref=${sha}`, [entry(sha)]);
  const gh = (args) => {
    assert.equal(args.length, 2);
    assert.equal(args[0], 'api');
    const url = `https://api.github.com/${args[1]}`;
    assert(responses.has(url), `Unexpected read: ${url}`);
    requests.push(url);
    return responses.get(url);
  };
  return { gh, requests, responses };
}

test('a different code commit can ship with the exact confirmed migration tree', async () => {
  const markers = [marker(applied)];
  const { gh, requests } = await fixture(markers);
  assert.equal(requireMigrationTree({ source, gh }), tree);
  const meet = github({ markers });
  assert.equal((await productionMigrationMarker(meet.readJson)).sha, applied);
  assert.deepEqual(requests, [
    `${directory}?ref=${source}`,
    ...meet.requests,
    `${directory}?ref=${applied}`,
  ]);
});

test('a same-commit marker still needs both production steps and the recorder window', async () => {
  const { gh, requests } = await fixture([marker(source)]);
  assert.equal(requireMigrationTree({ source, gh }), tree);
  assert.equal(requests.filter((url) => url.startsWith(directory)).length, 1);
  for (const invalid of [
    { steps: [] },
    { job: { run_attempt: 2 } },
    { jobsListing: { total_count: 2 } },
    { runInfo: { event: 'pull_request' } },
    { deployment: { created_at: '2026-12-08T00:00:00Z' } },
    { deployment: { creator: { login: 'untrusted' } } },
  ]) {
    const bad = await fixture([marker(source, invalid), marker(applied)]);
    assert.throws(
      () => requireMigrationTree({ source, gh: bad.gh }),
      /MEET_RELEASE_MIGRATION_MARKER_UNTRUSTED/
    );
    assert(!bad.requests.includes(`${API}/deployments/101/statuses`));
  }
});

test('missing or unsuccessful markers and unavailable reads stop publication', async () => {
  for (const markers of [
    [],
    [marker(source, { statuses: [{ state: 'failure' }] })],
  ]) {
    const { gh } = await fixture(markers);
    assert.throws(() => requireMigrationTree({ source, gh }), /MARKER_MISSING/);
  }
  assert.throws(
    () =>
      requireMigrationTree({
        source,
        gh: () => {
          throw new Error('offline');
        },
      }),
    /offline/
  );
});

test('rejects different trees even when the source is older than production', async () => {
  const { gh, responses } = await fixture();
  responses.set(`${directory}?ref=${applied}`, [
    entry(applied, 'd'.repeat(40)),
  ]);
  assert.throws(
    () => requireMigrationTree({ source, gh }),
    /migrations differ/
  );
});

test('requires an unambiguous directory bound to each exact commit and tree', async () => {
  for (const sha of [source, applied]) {
    const valid = entry(sha);
    for (const invalid of [
      null,
      [],
      [valid, valid],
      [{ ...valid, type: 'symlink' }],
      [{ ...valid, path: 'other/migrations' }],
      [{ ...valid, url: `${directory}/migrations?ref=main` }],
      [{ ...valid, git_url: `${API}/git/trees/${source}` }],
      [entry(sha, 'short')],
      Array(1000).fill(valid),
    ]) {
      const { gh, responses } = await fixture();
      responses.set(`${directory}?ref=${sha}`, invalid);
      assert.throws(
        () => requireMigrationTree({ source, gh }),
        assert.AssertionError
      );
    }
  }
  let reads = 0;
  assert.throws(() =>
    requireMigrationTree({ source: 'main', gh: () => reads++ })
  );
  assert.equal(reads, 0);
});

const hash = (type, bytes) =>
  createHash('sha1')
    .update(`${type} ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
const folder = 'apps/database/supabase/migrations/';
const first = '20260101000000_first.sql';
const second = '20260102000000_second.sql';
const third = '20260103000000_third.sql';
const fourth = '20260104000000_fourth.sql';
const confirmed = { [first]: 'select 1;', [second]: 'select 2;' };
const waiting = { ...confirmed, [third]: 'select 3;', [fourth]: 'select 4;' };
const listed = (name, text = waiting[name]) => ({
  path: folder + name,
  blob: hash('blob', Buffer.from(text)),
  sha256: createHash('sha256').update(text).digest('hex'),
  reason: 'The website does not use it.',
});
const treeUrl = (id) => `${API}/git/trees/${id}`;
const blobUrl = (text) => `${API}/git/blobs/${hash('blob', Buffer.from(text))}`;

// Real Git objects for both folders, served the way GitHub answers.
async function folders(after = waiting, before = confirmed) {
  const github = await fixture();
  const ids = [
    [source, after],
    [applied, before],
  ].map(([commit, files]) => {
    const rows = Object.keys(files)
      .sort()
      .map((path) => {
        const bytes = Buffer.from(files[path]);
        const sha = hash('blob', bytes);
        github.responses.set(`${API}/git/blobs/${sha}`, {
          sha,
          size: bytes.length,
          encoding: 'base64',
          content: bytes.toString('base64').replace(/(.{8})/gu, '$1\n'),
        });
        return { path, mode: '100644', type: 'blob', sha };
      });
    const id = hash(
      'tree',
      Buffer.concat(
        rows.flatMap(({ path, mode, sha }) => [
          Buffer.from(`${mode} ${path}\0`),
          Buffer.from(sha, 'hex'),
        ])
      )
    );
    github.responses.set(treeUrl(id), {
      sha: id,
      truncated: false,
      tree: rows,
    });
    github.responses.set(`${directory}?ref=${commit}`, [entry(commit, id)]);
    return id;
  });
  const check = (pending = [listed(third), listed(fourth)], app = 'web') =>
    requireMigrationTree({
      app,
      source,
      gh: github.gh,
      pending: () => pending,
    });
  return { ...github, ids, check };
}

test('the website may ship with newer listed migrations that wait for production', async () => {
  const { check, ids } = await folders();
  assert.equal(check(), ids[0]);
  // An entry for a file that is not in the source allows nothing and harms nothing.
  const one = await folders({ ...confirmed, [third]: waiting[third] });
  assert.equal(one.check(), one.ids[0]);
});

test('every other app needs exactly the confirmed migrations', async () => {
  for (const app of ['track', 'Web', 'web ', null]) {
    const { check, requests } = await folders();
    assert.throws(() => check(undefined, app), /migrations differ/);
    assert(!requests.some((url) => url.includes('/git/')));
  }
  const { gh } = await folders();
  assert.throws(
    () => requireMigrationTree({ source, gh }),
    /migrations differ/
  );
});

test('a file without its own exact entry stops the website', async () => {
  const entries = [listed(third), listed(fourth)];
  for (const pending of [
    [],
    entries.slice(1),
    [listed(third, 'select 33;'), entries[1]],
    [{ ...entries[0], blob: entries[1].blob }, entries[1]],
  ]) {
    const { check } = await folders();
    assert.throws(() => check(pending), /not applied and not listed/);
  }
  const { check } = await folders();
  assert.throws(
    () => check([{ ...entries[0], sha256: 'f'.repeat(64) }, entries[1]]),
    /other content/
  );
});

test('a confirmed migration may not change, move or disappear', async () => {
  for (const after of [
    { ...waiting, [first]: 'select 9;' },
    { [second]: confirmed[second], [third]: waiting[third] },
    {
      '20260101000000_renamed.sql': confirmed[first],
      [second]: confirmed[second],
      [third]: waiting[third],
    },
    { [first]: confirmed[first] },
  ]) {
    const { check } = await folders(after);
    assert.throws(() => check(), /Confirmed migration differs/);
  }
});

test('a listed migration has to be newer than all confirmed ones', async () => {
  for (const name of [
    '20260101120000_between.sql',
    '20260102000000_same_version.sql',
  ]) {
    const { check } = await folders({ ...confirmed, [name]: 'select 5;' });
    assert.throws(
      () => check([listed(name, 'select 5;')]),
      /not applied and not listed/
    );
  }
});

test('an incomplete or altered answer from GitHub stops the website', async () => {
  const changes = [
    (answer) => ({ ...answer, truncated: true }),
    ({ truncated: _, ...answer }) => answer,
    (answer) => ({ ...answer, sha: 'e'.repeat(40) }),
    (answer) => ({ ...answer, tree: [] }),
    (answer) => ({ ...answer, tree: answer.tree.slice(0, -1) }),
    (answer) => ({ ...answer, tree: [...answer.tree, answer.tree[0]] }),
    (answer) => ({
      ...answer,
      tree: answer.tree.map((row, i) => (i ? row : { ...row, mode: '120000' })),
    }),
    () => null,
  ];
  for (const index of [0, 1])
    for (const change of changes) {
      const { check, ids, responses } = await folders();
      const url = treeUrl(ids[index]);
      responses.set(url, change(responses.get(url)));
      assert.throws(() => check(), /migration (tree|entry)/);
    }
  for (const change of [
    (answer) => ({ ...answer, content: answer.content.slice(4) }),
    (answer) => ({ ...answer, encoding: 'none', content: '' }),
    (answer) => ({ ...answer, size: answer.size + 1 }),
    (answer) => ({ ...answer, sha: 'e'.repeat(40) }),
    () => null,
  ]) {
    const { check, responses } = await folders();
    const url = blobUrl(waiting[third]);
    responses.set(url, change(responses.get(url)));
    assert.throws(() => check(), /migration file|other content/);
  }
});

test('the list takes exact files only', () => {
  const entry = listed(third);
  for (const list of [
    null,
    {},
    [null],
    [entry, entry],
    [{ ...entry, extra: true }],
    [{ ...entry, reason: ' ' }],
    [{ ...entry, blob: '*' }],
    [{ ...entry, sha256: entry.blob }],
    [{ ...entry, path: folder + '*' }],
    [{ ...entry, path: folder + '20260103000000_*.sql' }],
    [{ ...entry, path: folder }],
    [{ ...entry, path: 'x'.repeat(folder.length) + third }],
  ])
    assert.throws(() => pendingByName(list), /pending migration/);
  assert.equal(pendingByName([]).size, 0);
});

test('each committed entry matches the migration in this repository', () => {
  for (const { path, blob, sha256 } of pendingByName(
    readPendingMigrations()
  ).values()) {
    const file = new URL('../../' + path, import.meta.url);
    if (!existsSync(file)) continue;
    const bytes = readFileSync(file);
    assert.equal(hash('blob', bytes), blob, path);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      sha256,
      path
    );
  }
});
