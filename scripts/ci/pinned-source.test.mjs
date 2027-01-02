import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { API, github, marker, run } from './meet-release-gates-fixture.mjs';
import { productionMigrationMarker } from './meet-release-gates.mjs';
import { readPendingMigrations } from './pinned-migrations.mjs';
import {
  confirmPinnedRelease,
  requirePinnedPublish,
  requirePinnedSource,
} from './pinned-source.mjs';
import {
  mainFixture,
  QUEUE_RUN,
  queueFixture,
  REFUSED,
  testAnswers,
} from './queue-test-proof-fixture.mjs';

const app = 'track';
const live = '1'.repeat(40);
const source = '2'.repeat(40);
const dispatch = '3'.repeat(40);
const main = '4'.repeat(40);
const later = '5'.repeat(40);
const tree = '6'.repeat(40);
const gates = [
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
  'turbo-unit-tests.yaml',
];
const artifact = Buffer.from('release candidate');
const digest = createHash('sha256').update(artifact).digest('hex');
const claim = { app, id: 'release-42', source };
const toolVersions = { node: '24.0.0' };
const commit = (sha, ...parents) => ({
  sha,
  parents: parents.map((id) => ({ sha: id })),
  commit: { committer: { date: new Date(Date.now() - 60_000).toISOString() } },
});
const historyPath = (sha) => `commits?sha=${sha}&per_page=100`;
const gatePath = (file) =>
  `actions/workflows/${file}/runs?event=push&branch=main&head_sha=${source}&per_page=100`;
const migrations = (sha) => `contents/apps/database/supabase?ref=${sha}`;
const compare = `compare/${live}...${source}?per_page=1`;

async function fixture() {
  const data = new Map();
  const requests = [];
  const { readJson } = github({ markers: [marker(live)] });
  await productionMigrationMarker(async (url) => {
    const response = await readJson(url);
    data.set(url.slice(API.length + 1), response);
    return response;
  });

  for (const ref of [source, live]) {
    const path = 'apps/database/supabase/migrations';
    data.set(migrations(ref), [
      {
        name: 'migrations',
        type: 'dir',
        path,
        sha: tree,
        url: `${API}/contents/${path}?ref=${ref}`,
        git_url: `${API}/git/trees/${tree}`,
      },
    ]);
  }
  const head = {
    ref: 'refs/heads/main',
    object: { type: 'commit', sha: main },
  };
  data.set('git/ref/heads/main', head);
  const rows = [
    commit(main, dispatch),
    commit(dispatch, source),
    commit(source, live),
    commit(live),
  ];
  data.set(historyPath(main), rows);
  data.set(historyPath(later), [commit(later, main), ...rows]);
  for (const [i, file] of gates.entries()) {
    const names = [
      ['Secret scan'],
      ['Type Check'],
      ['Oxfmt Format Check', 'Oxlint Lint Check'],
      ['Root script tests (24)', 'Unit Tests (24)'],
    ][i];
    const expected = [
      ['Scan for secrets'],
      ['Run type check'],
      ['Check Oxc formatting', 'Check Oxc linting'],
      [
        'Require all root script shards from one plan',
        'Require every unit-test shard',
      ],
    ];
    data.set('actions/runs/' + (100 + i) + '/attempts/1/jobs?per_page=100', {
      total_count: names.length,
      jobs: names.map((name, index) => ({
        name,
        run_id: 100 + i,
        head_sha: source,
        run_attempt: 1,
        status: 'completed',
        conclusion: 'success',
        steps: [
          {
            name: expected[i][index],
            status: 'completed',
            conclusion: 'success',
          },
        ],
      })),
    });
    if (i === 1) {
      const listing = data.get('actions/runs/101/attempts/1/jobs?per_page=100');
      listing.jobs.push({
        ...listing.jobs[0],
        conclusion: 'skipped',
        steps: [],
      });
      listing.total_count++;
    }
    data.set(gatePath(file), {
      total_count: 1,
      workflow_runs: [
        run(source, { id: 100 + i, path: `.github/workflows/${file}` }),
      ],
    });
  }
  data.set(compare, {
    status: 'ahead',
    base_commit: { sha: live },
    merge_base_commit: { sha: live },
    ahead_by: 1,
    behind_by: 0,
  });
  const gh = (args) => {
    assert.equal(args.length, 2);
    assert.equal(args[0], 'api');
    const prefix = 'repos/tutur3u/platform/';
    assert(args[1].startsWith(prefix));
    const path = args[1].slice(prefix.length);
    requests.push(path);
    assert(data.has(path), 'Unexpected read ' + path);
    return structuredClone(data.get(path));
  };
  const input = { app, source, dispatch, gh };
  const publish = {
    ...input,
    live,
    claim,
    artifact,
    digest,
    toolVersions,
    readCurrent: () => ({ claim: { ...claim }, live }),
  };
  return { data, requests, head, rows, input, publish };
}

test('main advancing before dispatch and again during CI never changes the selected source', async () => {
  const { input, publish, head, requests } = await fixture();
  const gh = (args) => {
    const result = input.gh(args);
    if (args[1].endsWith('git/ref/heads/main')) head.object.sha = later;
    return result;
  };
  const first = requirePinnedSource({ ...input, gh });
  assert.equal(first.source, source);
  assert.equal(first.dispatch, dispatch);
  assert.equal(first.mainHead, main);
  assert.equal(first.migrationTree, tree);
  assert.deepEqual(
    first.gates,
    Object.fromEntries(
      gates.map((file, i) => [file, { runId: 100 + i, attempt: 1 }])
    )
  );
  assert(requests.includes(historyPath(main)));
  assert(!requests.includes(historyPath(later)));
  const release = requirePinnedPublish(publish);
  assert.equal(release.mainHead, later);
  assert.equal(release.source, source);
  assert.deepEqual(release.gates, first.gates);
  assert(requests.includes(historyPath(later)));
});

test('history follows the first parent across pages, excluding merged side parents and unconnected dispatches', async () => {
  const { input, rows, data } = await fixture();
  data.set(historyPath(main), rows.slice(0, 2));
  data.set(historyPath(source), rows.slice(2));
  assert.equal(requirePinnedSource(input).source, source);
  rows[1].parents = [{ sha: live }, { sha: source }];
  data.set(historyPath(main), rows);
  assert.throws(() => requirePinnedSource(input), { code: 'PIN_HISTORY' });
  rows[0].parents = [{ sha: source }, { sha: dispatch }];
  assert.throws(() => requirePinnedSource(input), { code: 'PIN_HISTORY' });
  assert.throws(() => requirePinnedSource({ ...input, dispatch: live }), {
    code: 'PIN_HISTORY',
  });
});

test('age is checked on the pinned commit, including invalid and future timestamps', async () => {
  const { input, rows } = await fixture();
  for (const date of [
    'invalid',
    new Date(Date.now() - 8 * 86400000).toISOString(),
    new Date(Date.now() + 86400000).toISOString(),
  ]) {
    rows[2].commit.committer.date = date;
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_AGE' });
  }
});

test('each gate must prove the latest exact push on the platform main branch', async () => {
  const { input, data } = await fixture();
  for (const file of gates) {
    const path = gatePath(file);
    const good = data.get(path);
    const [green] = good.workflow_runs;
    for (const mutation of [
      { head_sha: main },
      { head_branch: 'production' },
      { event: 'workflow_dispatch' },
      { path: '.github/workflows/other.yaml' },
      { head_repository: { full_name: 'fork/platform' } },
      { status: 'in_progress' },
      { conclusion: 'skipped' },
      { run_attempt: 0 },
    ]) {
      data.set(path, {
        total_count: 1,
        workflow_runs: [{ ...green, ...mutation }],
      });
      assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
    }
    for (const bad of [
      { total_count: 0, workflow_runs: [] },
      { total_count: 2, workflow_runs: [green] },
      { total_count: 2, workflow_runs: [green, { ...green }] },
      {
        total_count: 2,
        workflow_runs: [
          green,
          { ...green, run_attempt: 2, conclusion: 'failure' },
        ],
      },
    ]) {
      data.set(path, bad);
      assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
    }
    data.set(path, good);
  }
  data.get(gatePath(gates[1])).workflow_runs[0].id = 100;
  assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
});

test('publication rechecks the production migration tree after admission', async () => {
  const { input, publish, data } = await fixture();
  assert.equal(requirePinnedSource(input).migrationTree, tree);
  const [entry] = data.get(migrations(live));
  entry.sha = '7'.repeat(40);
  entry.git_url = `${API}/git/trees/${entry.sha}`;
  assert.throws(() => requirePinnedPublish(publish), { code: 'PIN_DB' });
});

test('the website ships with listed migrations only, at build and at publication', async () => {
  const hash = (type, bytes) =>
    createHash('sha1')
      .update(`${type} ${bytes.length}\0`)
      .update(bytes)
      .digest('hex');
  const serve = ({ data }, ref, files) => {
    const rows = files.map(([path, bytes]) => {
      const sha = hash('blob', bytes);
      data.set(`git/blobs/${sha}`, {
        sha,
        size: bytes.length,
        encoding: 'base64',
        content: bytes.toString('base64'),
      });
      return { path, mode: '100644', type: 'blob', sha };
    });
    const sha = hash(
      'tree',
      Buffer.concat(
        rows.flatMap((row) => [
          Buffer.from(`100644 ${row.path}\0`),
          Buffer.from(row.sha, 'hex'),
        ])
      )
    );
    data.set(`git/trees/${sha}`, { sha, truncated: false, tree: rows });
    const [folder] = data.get(migrations(ref));
    folder.sha = sha;
    folder.git_url = `${API}/git/trees/${sha}`;
    return sha;
  };
  const before = [['20260101000000_first.sql', Buffer.from('select 1;')]];
  const listed = readPendingMigrations().map(({ path }) => [
    path.split('/').at(-1),
    readFileSync(new URL(`../../${path}`, import.meta.url)),
  ]);
  const web = { app: 'web', claim: { ...claim, app: 'web' } };
  const start = async (files) => {
    const state = await fixture();
    serve(state, live, before);
    const id = serve(state, source, files);
    return { ...state, id };
  };

  const allowed = await start([...before, ...listed]);
  assert.equal(
    requirePinnedSource({ ...allowed.input, app: 'web' }).migrationTree,
    allowed.id
  );
  const publish = {
    ...allowed.publish,
    ...web,
    readCurrent: () => ({ claim: { ...web.claim }, live }),
  };
  assert.equal(requirePinnedPublish(publish).migrationTree, allowed.id);

  const extra = ['20990101000000_unlisted.sql', Buffer.from('select 2;')];
  serve(allowed, source, [...before, ...listed, extra]);
  assert.throws(() => requirePinnedSource({ ...allowed.input, app: 'web' }), {
    code: 'PIN_DB',
  });
  assert.throws(() => requirePinnedPublish(publish), { code: 'PIN_DB' });

  const other = await start([...before, extra]);
  assert.throws(() => requirePinnedSource(other.input), { code: 'PIN_DB' });
  assert(!other.requests.some((path) => path.startsWith('git/trees/')));
});

test('the claim, nonempty artifact digest and tool versions must match before publication', async () => {
  const { publish } = await fixture();
  for (const wrong of [
    null,
    { ...claim, app: 'mail' },
    { ...claim, source: main },
    { ...claim, id: '' },
  ])
    assert.throws(() => requirePinnedPublish({ ...publish, claim: wrong }), {
      code: 'PIN_CLAIM',
    });
  for (const changed of [
    Buffer.from('altered'),
    Buffer.alloc(0),
    'release candidate',
  ])
    assert.throws(
      () => requirePinnedPublish({ ...publish, artifact: changed }),
      { code: 'PIN_HASH' }
    );
  assert.throws(
    () => requirePinnedPublish({ ...publish, digest: 'f'.repeat(64) }),
    { code: 'PIN_HASH' }
  );
  for (const versions of [{}, null, { node: '' }])
    assert.throws(
      () => requirePinnedPublish({ ...publish, toolVersions: versions }),
      { code: 'PIN_TOOL' }
    );
});

test('the live release must be a strict ancestor, including on a second start', async () => {
  const { publish, data } = await fixture();
  const receipt = requirePinnedPublish(publish);
  assert.equal(receipt.liveBefore, live);
  assert.throws(
    () => requirePinnedPublish({ ...publish, live: receipt.source }),
    { code: 'PIN_LIVE' }
  );
  const good = data.get(compare);
  for (const invalid of [
    { status: 'diverged' },
    { status: 'behind' },
    { ahead_by: 0 },
    { behind_by: 1 },
    { base_commit: { sha: main } },
    { merge_base_commit: { sha: dispatch } },
  ]) {
    data.set(compare, { ...good, ...invalid });
    assert.throws(() => requirePinnedPublish(publish), { code: 'PIN_LIVE' });
  }
});

test('only the selected source at the destination confirms a publish receipt', async () => {
  const { input, publish } = await fixture();
  const receipt = requirePinnedPublish(publish);
  assert.equal(receipt.digest, digest);
  assert.equal(receipt.claimId, claim.id);
  assert.deepEqual(receipt.toolVersions, toolVersions);
  const readDestination = () => ({ app, source, digest });
  assert.deepEqual(
    confirmPinnedRelease({ receipt, live: source, readDestination }),
    {
      ...receipt,
      liveAfter: source,
    }
  );
  for (const after of [live, main, undefined])
    assert.throws(
      () => confirmPinnedRelease({ receipt, live: after, readDestination }),
      {
        code: 'PIN_RECEIPT',
      }
    );
  for (const invalid of [
    requirePinnedSource(input),
    { ...receipt, ok: false },
    { ...receipt, claimId: '' },
    { ...receipt, digest: 'missing' },
  ])
    assert.throws(
      () =>
        confirmPinnedRelease({
          receipt: invalid,
          live: source,
          readDestination,
        }),
      { code: 'PIN_RECEIPT' }
    );
});

test('a successful workflow cannot hide a skipped or empty required job', async () => {
  for (let i = 0; i < 4; i++) {
    const { input, data } = await fixture();
    const job = data.get(
      'actions/runs/' + (100 + i) + '/attempts/1/jobs?per_page=100'
    ).jobs[0];
    job.conclusion = 'skipped';
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
    job.conclusion = 'success';
    job.steps = [];
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
  }
});

test('required steps must be unique and completed, even when a job is green', async () => {
  for (let i = 0; i < gates.length; i++) {
    const { data, input } = await fixture();
    const listing = data.get(
      'actions/runs/' + (100 + i) + '/attempts/1/jobs?per_page=100'
    );
    for (const job of listing.jobs.filter(
      (row) => row.conclusion === 'success'
    )) {
      const [good] = job.steps;
      for (const invalid of [
        [good, { ...good }],
        [good, { ...good, conclusion: 'failure' }],
        [{ ...good, status: 'in_progress' }],
        [{ ...good, status: undefined }],
      ]) {
        job.steps = invalid;
        assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
      }
      job.steps = [good];
    }
  }
});

test('Type Check requires exactly one successful run and one skipped job', async () => {
  const { data, input } = await fixture();
  const listing = data.get('actions/runs/101/attempts/1/jobs?per_page=100');
  const [green, skipped] = listing.jobs;
  const failed = { ...green, conclusion: 'failure' };
  for (const jobs of [
    [green, { ...green }],
    [green, failed],
    [failed, green],
    [green],
    [skipped],
    [skipped, { ...skipped }],
    [green, { ...skipped, status: 'in_progress' }],
  ]) {
    listing.jobs = jobs;
    listing.total_count = jobs.length;
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
  }
});

test('the final claim and live read follows all slow checks and rejects a second start', async () => {
  const { publish, requests } = await fixture();
  const readCurrent = () => {
    requests.push('current');
    return { claim: { ...claim }, live };
  };
  const receipt = requirePinnedPublish({ ...publish, readCurrent });
  assert.equal(receipt.claimId, claim.id);
  assert.equal(requests.at(-1), 'current');
  assert(requests.includes(compare));
  assert(requests.includes(migrations(live)));
  assert.throws(
    () => requirePinnedPublish({ ...publish, readCurrent: undefined }),
    { code: 'PIN_CLAIM' }
  );
  for (const changed of [
    undefined,
    { ...claim, id: 'other' },
    { ...claim, app: 'mail' },
    { ...claim, source: main },
  ]) {
    assert.throws(
      () =>
        requirePinnedPublish({
          ...publish,
          readCurrent: () => ({ claim: changed, live }),
        }),
      { code: 'PIN_CLAIM' }
    );
  }
  for (const changed of [undefined, source, main]) {
    assert.throws(
      () =>
        requirePinnedPublish({
          ...publish,
          readCurrent: () => ({ claim, live: changed }),
        }),
      { code: 'PIN_LIVE' }
    );
  }
});

test('readback binds the observed app and source to the digest or expected deployment ID', async () => {
  const { publish } = await fixture();
  const receipt = requirePinnedPublish(publish);
  const input = { receipt, live: source };
  const deploymentId = 'deployment-17';
  const observed = { app, source, deploymentId };
  assert.equal(
    confirmPinnedRelease({
      ...input,
      deploymentId,
      readDestination: () => observed,
    }).liveAfter,
    source
  );
  assert.throws(() => confirmPinnedRelease(input), { code: 'PIN_RECEIPT' });
  assert.throws(
    () => confirmPinnedRelease({ ...input, readDestination: () => observed }),
    { code: 'PIN_RECEIPT' }
  );
  for (const bad of [
    null,
    { app, source },
    { app, source, digest: 'f'.repeat(64) },
    { app: 'other', source, digest },
    { app, source: main, digest },
    { ...observed, deploymentId: 'wrong' },
    { ...observed, source: main },
    { ...observed, app: 'other' },
  ]) {
    assert.throws(
      () =>
        confirmPinnedRelease({
          ...input,
          deploymentId,
          readDestination: () => bad,
        }),
      { code: 'PIN_RECEIPT' }
    );
  }
});

test('asynchronous reads finish before publish and destination confirmation', async () => {
  const { publish } = await fixture();
  const receipt = await requirePinnedPublish({
    ...publish,
    readCurrent: async () => ({ claim, live }),
  });
  assert.equal(receipt.claimId, claim.id);
  await assert.rejects(
    async () =>
      requirePinnedPublish({
        ...publish,
        readCurrent: async () => ({ claim: null, live }),
      }),
    { code: 'PIN_CLAIM' }
  );
  await assert.rejects(
    async () =>
      requirePinnedPublish({
        ...publish,
        readCurrent: async () => ({ claim, live: main }),
      }),
    { code: 'PIN_LIVE' }
  );
  const input = { receipt, live: source };
  const confirmed = await confirmPinnedRelease({
    ...input,
    readDestination: async () => ({ app, source, digest }),
  });
  assert.equal(confirmed.liveAfter, source);
  await assert.rejects(
    async () =>
      confirmPinnedRelease({
        ...input,
        readDestination: async () => ({ app, source: main, digest }),
      }),
    { code: 'PIN_RECEIPT' }
  );
});

test('failed provider reads and a wrong digest despite a matching deployment fail closed', async () => {
  const { publish } = await fixture();
  const fail = async () => {
    throw new Error('unavailable');
  };
  await assert.rejects(
    () => requirePinnedPublish({ ...publish, readCurrent: fail }),
    { code: 'PIN_CLAIM' }
  );
  const receipt = requirePinnedPublish(publish);
  const input = { receipt, live: source };
  await assert.rejects(
    () => confirmPinnedRelease({ ...input, readDestination: fail }),
    { code: 'PIN_RECEIPT' }
  );
  for (const deploymentId of [undefined, 'version-123']) {
    assert.throws(
      () =>
        confirmPinnedRelease({
          ...input,
          deploymentId,
          readDestination: () => ({
            app,
            source,
            deploymentId,
            digest: 'e'.repeat(64),
          }),
        }),
      { code: 'PIN_RECEIPT' }
    );
  }
});

async function unfinishedMain(change = () => {}) {
  const { input, data } = await fixture();
  const queue = queueFixture(source);
  const own = mainFixture(source);
  change(queue, own);
  for (const [path, answer] of Object.entries(testAnswers(queue, own, source)))
    data.set(path, answer);
  return input;
}

test('the queue run proves Test while the main run of the same commit is unfinished', async () => {
  const { gates: proven } = requirePinnedSource(await unfinishedMain());
  assert.deepEqual(proven['turbo-unit-tests.yaml'], {
    runId: QUEUE_RUN,
    attempt: 1,
  });
});

for (const [name, change] of Object.entries(REFUSED)) {
  test(`a pin is refused with ${name}`, async () => {
    const input = await unfinishedMain(change);
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
  });
}
