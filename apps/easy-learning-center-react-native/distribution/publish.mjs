import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import {
  confirmPinnedRelease,
  freshReleaseRead,
  requirePinnedPublish,
} from '../../../scripts/ci/pinned-source.mjs';
import { inspect } from './asc-internal.mjs';
import { selection } from './source.mjs';
import { checkHold, receipt, verifyCurrentInputs } from './train.mjs';

const api = 'repos/tutur3u/platform/';
const read = (path) => freshReleaseRead(['api', api + path]);

// Workflow concurrency holds the exclusive writer. Authenticate the immutable
// reservation inside that window, including the exact attempt and IPA hash.
export function reservation(env, get, download) {
  const id = env.EASY_ATTEMPT_ID;
  assert.match(id, /^[1-9]\d*$/u);
  assert.match(env.GITHUB_RUN_ID, /^[1-9]\d*$/u);
  const run = get('actions/runs/' + env.GITHUB_RUN_ID);
  assert.equal(String(run.id), env.GITHUB_RUN_ID);
  assert.equal(String(run.run_attempt), env.GITHUB_RUN_ATTEMPT);
  assert.equal(run.path, '.github/workflows/easy-parent-app-build.yaml');
  assert.equal(run.head_sha, env.GITHUB_SHA);
  assert.equal(run.head_branch, 'main');
  assert.equal(run.status, 'in_progress');
  const name = 'easy-ios-attempt-' + env.BUILD_NUMBER;
  const list = get('actions/artifacts?name=' + name + '&per_page=2');
  assert.equal(list.total_count, 1);
  assert.equal(list.artifacts.length, 1);
  const [artifact] = list.artifacts;
  assert.equal(artifact.expired, false);
  assert.equal(artifact.name, name);
  assert.equal(String(artifact.id), id);
  assert.equal(String(artifact.workflow_run.id), env.GITHUB_RUN_ID);
  assert.equal(artifact.workflow_run.head_sha, env.GITHUB_SHA);
  assert.equal(artifact.workflow_run.head_branch, 'main');
  const expected = [
    env.SOURCE_SHA,
    env.GITHUB_SHA,
    env.EASY_CHECKED_SHA256,
    env.BUILD_NUMBER,
    env.GITHUB_RUN_ID,
    env.GITHUB_RUN_ATTEMPT,
  ];
  const record = download(id);
  assert.equal(record, expected.join(' ') + '\n');
  return { id, source: record.split(' ')[0], number: env.BUILD_NUMBER };
}

function download(id) {
  const input = execFileSync(
    'gh',
    ['api', api + 'actions/artifacts/' + id + '/zip'],
    {
      timeout: 20000,
      maxBuffer: 65536,
    }
  );
  // The upload shell runs here in a fresh mode-0700 directory.
  const zip = 'attempt-' + id + '.zip';
  writeFileSync(zip, input, { flag: 'wx', mode: 0o600 });
  try {
    return execFileSync('unzip', ['-p', zip, 'easy-attempt.txt'], {
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 1024,
    });
  } finally {
    unlinkSync(zip);
  }
}

export async function deliver({
  env,
  checkout,
  artifact,
  toolVersions,
  get,
  gh,
  downloadClaim,
  apple,
  upload,
  verifyInputs = verifyCurrentInputs,
  verifyArtifact = () => {},
  pause = delay,
}) {
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.EASY_OFFLINE_DEMO, 'true');
  assert.match(env.BUILD_NUMBER, /^[1-9]\d{0,8}$/u);
  assert.ok(!checkHold(env.EASY_RELEASE_HOLD));
  const input = selection(env, checkout);
  const readCurrent = async () => {
    const current = await apple();
    assert.equal(current.state, 'VALID');
    assert.equal(current.asset.app, input.app);
    assert.match(current.asset.digest, /^[a-f0-9]{64}$/u);
    assert.equal(Number(current.version) + 1, Number(env.BUILD_NUMBER));
    const live = receipt(
      current.version,
      env.EASY_INITIAL_RECEIPT,
      get,
      current.asset.digest
    );
    const bound = reservation(env, get, downloadClaim);
    return {
      claim: { id: bound.id, app: input.app, source: bound.source },
      live,
      current,
    };
  };
  const before = await readCurrent();
  const proof = await requirePinnedPublish({
    ...input,
    gh,
    claim: before.claim,
    live: before.live,
    artifact,
    digest: env.EASY_CHECKED_SHA256,
    toolVersions,
    readCurrent: async () => {
      const { claim, live } = await readCurrent();
      return { claim, live };
    },
  });
  const readTip = () => {
    const ref = gh(['api', api + 'git/ref/heads/main']);
    assert.equal(ref.ref, 'refs/heads/main');
    assert.equal(ref.object.type, 'commit');
    assert.match(ref.object.sha, /^[a-f0-9]{40}$/u);
    return ref.object.sha;
  };
  let tip = readTip();
  for (let pass = 0; ; pass++) {
    assert.ok(pass < 3, 'EASY main did not stabilize');
    assert.equal(
      await verifyInputs(input.source, tip),
      true,
      'EASY inputs changed'
    );
    verifyArtifact();
    assert.deepEqual(await readCurrent(), before);
    const latest = readTip();
    if (latest === tip) break;
    tip = latest;
  }
  await upload();

  let observed;
  const readDestination = async () => {
    const after = await apple();
    assert.equal(after.state, 'VALID');
    assert.notEqual(after.id, before.current.id);
    assert.equal(after.version, env.BUILD_NUMBER);
    assert.equal(after.asset.app, input.app);
    assert.equal(after.asset.digest, proof.digest);
    const bound = reservation(env, get, downloadClaim);
    assert.equal(bound.number, after.version);
    if (observed) assert.deepEqual(after, observed);
    observed = after;
    return {
      app: after.asset.app,
      source: bound.source,
      digest: after.asset.digest,
    };
  };
  for (let attempt = 0; attempt < 16; attempt++) {
    if (attempt) await pause(30000);
    const after = await apple();
    if (
      after.id === before.current.id &&
      after.version === before.current.version
    )
      continue;
    assert.notEqual(after.id, before.current.id);
    assert.equal(after.version, env.BUILD_NUMBER);
    if (after.state === 'PROCESSING') continue;
    observed = after;
    const destination = await readDestination();
    const confirmed = await confirmPinnedRelease({
      receipt: proof,
      live: destination.source,
      readDestination,
    });
    return {
      ...confirmed,
      build: observed.version,
      appleId: observed.id,
      destination: observed.asset,
      priorAppleId: before.current.id,
    };
  }
  throw new Error('Reconcile EASY upload with Apple before retrying');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  const key = readFileSync(0);
  const ipa = process.argv[2];
  const result = await deliver({
    env,
    checkout: execFileSync(
      'git',
      ['-C', env.GITHUB_WORKSPACE, 'rev-parse', 'HEAD'],
      {
        encoding: 'utf8',
      }
    ).trim(),
    artifact: readFileSync(ipa),
    toolVersions: {
      node: process.versions.node,
      xcode: execFileSync('xcodebuild', ['-version'], { encoding: 'utf8' })
        .trim()
        .replace(/\s+/gu, '-'),
    },
    get: read,
    gh: freshReleaseRead,
    downloadClaim: download,
    apple: () => inspect(key, true),
    verifyArtifact() {
      assert.equal(
        createHash('sha256').update(readFileSync(ipa)).digest('hex'),
        env.EASY_CHECKED_SHA256
      );
    },
    upload() {
      const appleEnv = { ...env };
      delete appleEnv.GH_TOKEN;
      execFileSync(
        'xcrun',
        [
          'altool',
          '--upload-package',
          ipa,
          '--api-key',
          env.EASY_ASC_KEY_ID,
          '--api-issuer',
          env.EASY_ASC_ISSUER_ID,
        ],
        { env: appleEnv, stdio: ['ignore', 'inherit', 'inherit'] }
      );
    },
  });
  appendFileSync(env.GITHUB_OUTPUT, 'proof=' + JSON.stringify(result) + '\n');
}
