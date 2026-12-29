import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  latestBuild,
  observedAsset,
} from '../../apps/easy-learning-center-react-native/distribution/asc-internal.mjs';
import { admitPush } from '../../apps/easy-learning-center-react-native/distribution/admit.mjs';
import { deliver } from '../../apps/easy-learning-center-react-native/distribution/publish.mjs';
import { selection } from '../../apps/easy-learning-center-react-native/distribution/source.mjs';
import { API, github, marker, run } from './meet-release-gates-fixture.mjs';
import { productionMigrationMarker } from './meet-release-gates.mjs';
import { requirePinnedSource } from './pinned-source.mjs';
import { readWorkflow } from './workflow-yaml-test-helper.js';

const live = '1'.repeat(40);
const source = '2'.repeat(40);
const dispatch = '3'.repeat(40);
const later = '4'.repeat(40);
const artifact = Buffer.from('checked IPA');
const digest = createHash('sha256').update(artifact).digest('hex');
const build = (version, processingState = 'VALID') => ({
  type: 'builds',
  id: 'apple-' + version,
  attributes: { version, processingState, expired: false },
});

function observed(version, processingState = 'VALID') {
  return {
    ...latestBuild([build(version, processingState)]),
    asset: { app: 'easy', digest: version === '7' ? '7'.repeat(64) : digest },
  };
}

async function fixture() {
  const env = {
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: dispatch,
    SOURCE_SHA: source,
    EASY_SOURCE_SHA: source,
    EASY_OFFLINE_DEMO: 'true',
    EASY_ATTEMPT_ID: '41',
    EASY_INITIAL_RECEIPT: '7:' + live,
    EASY_CHECKED_SHA256: digest,
    GITHUB_RUN_ID: '42',
    GITHUB_RUN_ATTEMPT: '1',
    BUILD_NUMBER: '8',
  };
  const state = { main: dispatch, uploads: 0, status: 'ahead', version: '7' };
  const data = new Map();
  const { readJson } = github({ markers: [marker(source)] });
  await productionMigrationMarker(async (url) => {
    const response = await readJson(url);
    data.set(url.slice(API.length + 1), response);
    return response;
  });
  const path = 'apps/database/supabase/migrations';
  const tree = 'f'.repeat(40);
  data.set('contents/apps/database/supabase?ref=' + source, [
    {
      name: 'migrations',
      type: 'dir',
      path,
      sha: tree,
      url: API + '/contents/' + path + '?ref=' + source,
      git_url: API + '/git/trees/' + tree,
    },
  ]);
  const gates = {
    'security-checks.yaml': [['Secret scan', 'Scan for secrets']],
    'type-check.yaml': [['Type Check', 'Run type check']],
    'oxc-check.yaml': [
      ['Oxfmt Format Check', 'Check Oxc formatting'],
      ['Oxlint Lint Check', 'Check Oxc linting'],
    ],
    'turbo-unit-tests.yaml': [
      [
        'Root script tests (24)',
        'Require all root script shards from one plan',
      ],
      ['Unit Tests (24)', 'Require every unit-test shard'],
    ],
  };
  let id = 100;
  for (const [file, steps] of Object.entries(gates)) {
    id++;
    data.set(
      'actions/workflows/' +
        file +
        '/runs?event=push&branch=main&head_sha=' +
        source +
        '&per_page=100',
      {
        total_count: 1,
        workflow_runs: [run(source, { id, path: '.github/workflows/' + file })],
      }
    );
    const jobs = steps.map(([name, step]) => ({
      name,
      run_id: id,
      run_attempt: 1,
      head_sha: source,
      status: 'completed',
      conclusion: 'success',
      steps: [{ name: step, status: 'completed', conclusion: 'success' }],
    }));
    if (file === 'type-check.yaml')
      jobs.push({ ...jobs[0], conclusion: 'skipped', steps: [] });
    data.set('actions/runs/' + id + '/attempts/1/jobs?per_page=100', {
      jobs,
      total_count: jobs.length,
    });
  }
  const gh = ([, url]) => {
    const route = url.slice('repos/tutur3u/platform/'.length);
    if (route === 'git/ref/heads/main')
      return {
        ref: env.GITHUB_REF,
        object: { type: 'commit', sha: state.main },
      };
    if (route === 'commits?sha=' + state.main + '&per_page=100') {
      const chain = [later, dispatch, source, live];
      return chain.slice(chain.indexOf(state.main)).map((sha) => ({
        sha,
        parents: [{ sha: chain[chain.indexOf(sha) + 1] }],
        commit: {
          committer: { date: new Date(Date.now() - 1000).toISOString() },
        },
      }));
    }
    if (route.includes('/runs?head_sha=' + source)) {
      return { workflow_runs: [run(source)] };
    }
    if (
      route ===
      'compare/' + source + '...' + state.main + '?per_page=1&page=2'
    ) {
      return {
        status: 'ahead',
        base_commit: { sha: source },
        merge_base_commit: { sha: source },
        ahead_by: 1,
        behind_by: 0,
        total_commits: 1,
        commits: [],
      };
    }
    if (route === 'compare/' + live + '...' + source + '?per_page=1')
      return {
        status: state.status,
        ahead_by: 1,
        behind_by: 0,
        base_commit: { sha: live },
        merge_base_commit: { sha: live },
      };
    assert.ok(data.has(route), route);
    return data.get(route);
  };
  const options = {
    env,
    checkout: dispatch,
    artifact,
    gh,
    toolVersions: { xcode: '27' },
    get(key) {
      if (key === 'actions/runs/42')
        return {
          id: 42,
          run_attempt: 1,
          path: '.github/workflows/easy-parent-app-build.yaml',
          head_sha: dispatch,
          head_branch: 'main',
          status: 'in_progress',
        };
      if (key === 'actions/artifacts?name=easy-ios-receipt-7&per_page=2')
        return { total_count: 0, artifacts: [] };
      assert.equal(key, 'actions/artifacts?name=easy-ios-attempt-8&per_page=2');
      return {
        total_count: 1,
        artifacts: [
          {
            name: 'easy-ios-attempt-8',
            id: 41,
            expired: false,
            workflow_run: { id: 42, head_sha: dispatch, head_branch: 'main' },
          },
        ],
      };
    },
    downloadClaim: () => [source, dispatch, digest, 8, 42, 1].join(' ') + '\n',
    apple: () => observed(state.version),
    upload() {
      state.uploads++;
      state.version = '8';
    },
    verifyInputs: async (sha) => sha === source,
    pause: async () => {},
  };
  return { env, options, state };
}

test('EASY preserves the reviewed source across dispatch, build and rerun', async () => {
  const { env, options, state } = await fixture();
  const receive = () =>
    admitPush(env, dispatch, options.gh, undefined, ({ source: sha }) => {
      assert.equal(sha, source);
      return new Proxy({}, { get: () => ({ source: sha }) });
    });
  assert.equal(receive(), dispatch);
  const input = selection(env, dispatch);
  const admitted = requirePinnedSource({ ...input, gh: options.gh });
  assert.equal(admitted.mainHead, dispatch);
  assert.equal(admitted.source, source);
  state.main = later;
  assert.equal(receive(), later);
  const proof = await deliver(options);
  assert.equal(proof.mainHead, later);
  assert.equal(proof.dispatch, dispatch);
  assert.equal(proof.liveBefore, live);
  assert.equal(proof.liveAfter, source);
  assert.equal(proof.digest, digest);
  assert.equal(proof.appleId, 'apple-8');
  await assert.rejects(deliver(options));
  env.GITHUB_RUN_ATTEMPT = '2';
  assert.deepEqual(selection(env, dispatch), input);
  await assert.rejects(deliver(options));
  assert.equal(state.uploads, 1);
});

test('missing, duplicate, older or substituted evidence never reaches Apple upload', async () => {
  for (const change of [
    ({ env }) => {
      env.EASY_INITIAL_RECEIPT = '';
    },
    ({ env }) => {
      env.EASY_INITIAL_RECEIPT = '7:' + source;
    },
    ({ state }) => {
      state.status = 'behind';
    },
    ({ env }) => {
      env.EASY_ATTEMPT_ID = '40';
    },
    ({ env }) => {
      env.EASY_RELEASE_HOLD =
        '{"reason":"hold","until":"2099-12-01T00:00:00Z"}';
    },
    ({ options }) => {
      options.artifact = Buffer.from('other');
    },
    ({ options }) => {
      options.checkout = source;
    },
    ({ options }) => {
      options.apple = () => latestBuild([build('7'), build('7')]);
    },
    ({ options }) => {
      options.apple = () => observed('7', 'PROCESSING');
    },
  ]) {
    const sample = await fixture();
    change(sample);
    await assert.rejects(deliver(sample.options));
    assert.equal(sample.state.uploads, 0);
  }
});

test('a racing release stops upload and ambiguous Apple readback never retries it', async () => {
  for (const race of [true, false]) {
    const { options, state } = await fixture();
    let reads = 0;
    options.apple = () =>
      observed(state.uploads || (race && ++reads > 1) ? '9' : '7');
    await assert.rejects(deliver(options));
    assert.equal(state.uploads, race ? 0 : 1);
  }
});

test('EASY keeps trusted controls separate and file-only inputs out of delivery', () => {
  const { jobs, env } = readWorkflow('easy-parent-app-build.yaml', {
    raw: true,
  });
  assert.equal(
    env.SOURCE_SHA,
    '${{ inputs.source_sha || inputs.expected_sha || github.sha }}'
  );
  assert.ok(
    jobs.admit.if.includes(
      "(vars.EASY_PINNED_DELIVERY == 'true' || (github.event_name == 'workflow_dispatch' && (inputs.platform == 'ios' || inputs.platform == 'android'))) &&"
    )
  );
  assert.match(
    jobs.admit.if,
    /inputs.source_sha == '' && inputs.expected_sha == github.sha/u
  );
  for (const name of [
    'admit',
    'changes',
    'allocate',
    'sign-ios',
    'upload-internal',
  ])
    assert.equal(jobs[name].steps[0].with.ref, '${{ github.sha }}');
  for (const name of [
    'compile-ios',
    'compile-android',
    'compile-simulator',
    'launch-ios',
    'check-ios',
    'check-android',
  ])
    assert.equal(jobs[name].steps[0].with.ref, '${{ env.SOURCE_SHA }}');
  assert.equal(jobs['sign-ios'].steps[2].with.ref, '${{ env.SOURCE_SHA }}');
  assert.equal(
    jobs['upload-internal'].steps.at(-1).env.EASY_ATTEMPT_ID,
    '${{ steps.attempt.outputs.artifact-id }}'
  );
  assert.equal(
    jobs.receipt.steps[0].env.PROOF,
    '${{ needs.upload-internal.outputs.proof }}'
  );
});

test('relevant changes after reservation block the transfer', async () => {
  const { options, state } = await fixture();
  options.verifyInputs = async (sha) => {
    assert.equal(sha, source);
    return false;
  };
  await assert.rejects(deliver(options), /EASY inputs changed/u);
  assert.equal(state.uploads, 0);
});

for (const drift of ['relevant', 'unrelated', 'continuous']) {
  test('main moves during the final reservation read: ' + drift, async () => {
    const { options, state } = await fixture();
    const tips = [];
    options.verifyInputs = async (sha, tip) => {
      assert.equal(sha, source);
      tips.push(tip);
      return drift !== 'relevant' || tip === dispatch;
    };
    const download = options.downloadClaim;
    options.downloadClaim = (id) => {
      if (tips.length === 1 || (drift === 'continuous' && tips.length > 0))
        state.main = state.main === dispatch ? later : dispatch;
      return download(id);
    };
    if (drift === 'unrelated') {
      await deliver(options);
      assert.equal(state.uploads, 1);
    } else {
      await assert.rejects(
        deliver(options),
        /inputs changed|did not stabilize/u
      );
      assert.equal(state.uploads, 0);
    }
    assert.deepEqual(
      tips,
      drift === 'continuous' ? [dispatch, later, dispatch] : [dispatch, later]
    );
  });
}

test('a lost claim after slow checks stops the store write', async () => {
  const { options, state } = await fixture();
  const get = options.get;
  let claims = 0;
  options.get = (key) => {
    const result = get(key);
    if (key === 'actions/runs/42' && ++claims > 1) result.status = 'completed';
    return result;
  };
  await assert.rejects(deliver(options), { code: 'PIN_CLAIM' });
  assert.equal(claims, 2);
  assert.equal(state.uploads, 0);
});

test('same source and number with a different Apple IPA cannot confirm', async () => {
  const { options, state } = await fixture();
  options.apple = () => {
    const result = observed(state.version);
    if (state.uploads) result.asset.digest = '8'.repeat(64);
    return result;
  };
  await assert.rejects(deliver(options));
  assert.equal(state.uploads, 1);
});

test('Apple proof binds the app, exact build, upload and SHA-256 asset', () => {
  const app = {
    type: 'apps',
    id: '6849739906',
    attributes: { bundleId: 'com.tuturuuu.partner.easylearningcenter' },
  };
  const latest = observed('8');
  const ref = { type: 'buildUploadFiles', id: 'file-8' };
  const file = {
    assetType: 'ASSET',
    uti: 'com.apple.ipa',
    sourceFileChecksums: { file: { algorithm: 'SHA_256', hash: digest } },
  };
  const page = {
    data: [
      {
        type: 'buildUploads',
        id: 'up-8',
        attributes: { cfBundleVersion: '8', platform: 'IOS' },
        relationships: {
          build: { data: { type: 'builds', id: latest.id } },
          assetFile: { data: ref },
        },
      },
    ],
    included: [{ ...ref, attributes: file }],
  };
  assert.equal(observedAsset(app, latest, page).digest, digest);
  assert.throws(() => observedAsset({ ...app, id: 'other' }, latest, page));
  assert.throws(() => observedAsset(app, { ...latest, id: 'other' }, page));
  assert.throws(() => observedAsset(app, latest, { ...page, included: [] }));
  file.sourceFileChecksums.file.algorithm = 'MD5';
  assert.throws(() => observedAsset(app, latest, page));
});
