import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { API, github, marker, run } from '../ci/meet-release-gates-fixture.mjs';
import { productionMigrationMarker } from '../ci/meet-release-gates.mjs';
import { admitWorkflowRelease } from '../ci/workflow-release-admission.mjs';
import {
  runStoreGate,
  prepareStore,
  confirmStore,
  storeReaders,
  assertCurrent,
} from './pinned-store.mjs';
import { committedPlayBuild } from './play-beta.mjs';
import { runMode } from './review-queue-decision.mjs';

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
    assert(data.has(path), 'Unexpected read ' + path);
    return structuredClone(data.get(path));
  };
  const env = {
    PIN_MOBILE: 'true',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: dispatch,
    GITHUB_RUN_ID: '999',
    GITHUB_RUN_ATTEMPT: '1',
    SOURCE_SHA: source,
    PIN_BUILD: '12',
    PIN_PLATFORM: 'android',
    PIN_DIGEST: digest,
  };
  const active = run(dispatch, {
    id: 999,
    event: 'workflow_dispatch',
    path: '.github/workflows/mobile-deploy-stores.yaml',
    status: 'in_progress',
    display_title: `Mobile Store Deployment ${source} (release)`,
  });
  data.set('actions/runs/999', active);
  const entries = [
    { build: 11, sha: live },
    { build: 12, sha: source },
  ];
  const admit = () =>
    admitWorkflowRelease({ appDir: 'apps/mobile', env, gh, head: dispatch });
  const observed = { bundleId: 'com.tuturuuu.app.mobile', build: '11', digest };
  const readers = storeReaders(
    env,
    gh,
    () => entries,
    async () => observed
  );
  const publish = { env, gh, ...readers, artifact, toolVersions };
  return { admit, publish, head, active, data, observed, entries };
}

test('moving main and reruns preserve the release source', async () => {
  const { admit, publish, head, active, observed } = await fixture();
  assert.equal(runMode(active), 'release');
  assert.equal(admit().mainHead, main);
  head.object.sha = later;
  assert.equal(admit().source, source);
  const receipt = await prepareStore(publish);
  assert.equal(receipt.dispatch, dispatch);
  assert.equal(receipt.mainHead, later);
  assert.equal(receipt.source, source);
  assert.equal(receipt.digest, digest);
  await assert.rejects(confirmStore({ ...publish, receipt }));
  observed.build = '12';
  const proof = await confirmStore({ ...publish, receipt });
  assert.equal(proof.liveAfter, source);
  assert.equal(proof.destination.digest, digest);
  await assert.rejects(prepareStore(publish));
  observed.build = '11';
  active.run_attempt = 2;
  await assert.rejects(prepareStore(publish));
  publish.env.GITHUB_RUN_ATTEMPT = '2';
  assert.equal((await prepareStore(publish)).source, source);
  await assert.rejects(assertCurrent(receipt, publish.readCurrent));
});

test('missing, duplicate, newer and unrelated live builds stop publication', async () => {
  const { publish, data, entries, observed } = await fixture();
  entries.push({ build: 13, sha: later });
  for (const build of [undefined, '10', '12', '13']) {
    observed.build = build;
    await assert.rejects(prepareStore(publish));
  }
  entries.pop();
  observed.build = '11';
  entries[0].sha = source;
  await assert.rejects(prepareStore(publish), /PIN_LIVE/u);
  entries[0].sha = live;
  for (const status of ['behind', 'diverged']) {
    data.get(compare).status = status;
    await assert.rejects(prepareStore(publish), /PIN_LIVE/u);
  }
});

test('missing pins, changed bytes and lease loss during gate reads fail closed', async () => {
  const { admit, publish, active } = await fixture();
  publish.env.SOURCE_SHA = '';
  assert.throws(admit, /source_sha/u);
  publish.env.SOURCE_SHA = source;
  await assert.rejects(
    prepareStore({ ...publish, artifact: Buffer.from('changed') }),
    /PIN_HASH/u
  );
  const gh = (args) => {
    const result = publish.gh(args);
    if (args[1].endsWith(compare)) active.status = 'completed';
    return result;
  };
  await assert.rejects(prepareStore({ ...publish, gh }));
  assert.equal(active.status, 'completed');
});

test('same source with a different artifact or application cannot confirm', async () => {
  const { publish, observed } = await fixture();
  const receipt = await prepareStore(publish);
  observed.build = '12';
  observed.digest = '9'.repeat(64);
  await assert.rejects(confirmStore({ ...publish, receipt }));
  observed.digest = digest;
  observed.bundleId = 'wrong.app';
  await assert.rejects(confirmStore({ ...publish, receipt }));
});

test('the final Play guard rejects a superseding public allocation', async () => {
  const { publish, entries, observed } = await fixture();
  const receipt = await prepareStore(publish);
  const release = {
    releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
    activeArtifacts: [{ versionCode: 11 }],
  };
  const page = { releases: [release] };
  Object.assign(observed, committedPlayBuild(page));
  assert.equal(observed.build, '11');
  await assertCurrent(receipt, publish.readCurrent);
  entries.unshift({ build: 13, sha: later });
  await assert.rejects(
    assertCurrent(receipt, publish.readCurrent),
    /Superseded/u
  );
  for (const activeArtifacts of [
    [],
    [{ versionCode: '11' }],
    [{ versionCode: 11 }, { versionCode: 12 }],
  ]) {
    assert.throws(() =>
      committedPlayBuild({ releases: [{ ...release, activeArtifacts }] })
    );
  }
  assert.throws(() => committedPlayBuild({ ...page, nextPageToken: 'more' }));
});

test('a different committed source between admission and write blocks the write', async () => {
  const { publish, entries } = await fixture();
  const receipt = await prepareStore(publish);
  entries[0].sha = later;
  await assert.rejects(assertCurrent(receipt, publish.readCurrent));
});

test('TestFlight stops before the provider when upload identity cannot be verified', async () => {
  await assert.rejects(
    runStoreGate({ PIN_MOBILE: 'true', PIN_PLATFORM: 'ios' }, 'before'),
    /TestFlight upload proof unavailable/u
  );
});

test('a destination change on the shared final read invalidates the receipt', async () => {
  const { publish, observed } = await fixture();
  const receipt = await prepareStore(publish);
  observed.build = '12';
  let reads = 0;
  const readDestination = async () => {
    if (++reads === 2) observed.digest = 'f'.repeat(64);
    return publish.readDestination();
  };
  await assert.rejects(
    confirmStore({ receipt, readDestination }),
    /PIN_RECEIPT/u
  );
  assert.equal(reads, 2);
});
