import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import {
  assertSecretSource,
  provesUploadLeftover,
} from './web-vinext-hosted-leftover.mjs';
import {
  current,
  deployment,
  FAMILY,
  leftover,
  NEXT,
  ORPHAN,
  providerFixture,
} from './web-vinext-hosted-provider.fixture.mjs';
import {
  loadFailedPublishReceipts,
  onceReceipts,
  readPublishReceipt,
  trustedPublishRun,
} from './web-vinext-hosted-rollback.mjs';

const INACTIVE_SECRETS = /Cannot verify secret inheritance/u;
const STARTED = '2026-12-06T12:46:59.652Z';
const FINISHED = '2026-12-06T12:47:19.452Z';
const AUTHOR = 'hosted-publisher';
const serving = {
  ...structuredClone(current),
  metadata: { author_id: AUTHOR },
};
const projected = leftover((next) => {
  next.metadata = { created_on: '2026-12-06T12:47:10.000Z', author_id: AUTHOR };
});
const OTHER = '00000000-0000-4000-8000-000000000009';

// Shape of a publish that stopped while uploading: candidates exist, nothing staged.
const uploadStop = (leg = {}, edit = () => {}) => {
  const receipt = {
    sha: ORPHAN,
    sealRunId: '47650568374',
    runIdentity: '47651050625',
    startedAt: STARTED,
    families: {
      [FAMILY]: {
        sealSha256: 'b'.repeat(64),
        status: 'uploaded',
        preimage: { version: current.id, deployment: deployment.id },
        candidateVersion: projected.id,
        ...leg,
      },
    },
    failed: true,
    finishedAt: FINISHED,
  };
  edit(receipt);
  return receipt;
};
const lostResponse = () =>
  uploadStop({ status: 'uploading' }, (receipt) => {
    delete receipt.families[FAMILY].candidateVersion;
    Object.assign(receipt.families[FAMILY], {
      failurePhase: 'uploading',
      failureCheck: 'unclassified',
      failedAt: '2026-12-06T12:47:18.298Z',
    });
  });
// Shape of the retry that then stopped at the secret source check.
const preimageStop = () => ({
  sha: ORPHAN,
  runIdentity: '47652702510',
  startedAt: '2026-12-06T13:05:10.245Z',
  families: {
    [FAMILY]: {
      sealSha256: 'b'.repeat(64),
      status: 'reading-preimage',
      failurePhase: 'reading-preimage',
      failureCheck: 'secret-inheritance',
    },
  },
  failed: true,
  finishedAt: '2026-12-06T13:05:11.481Z',
});
const input = (edit = () => {}) => {
  const value = {
    family: FAMILY,
    current: structuredClone(serving),
    projected: structuredClone(projected),
    projectedSha: ORPHAN,
    history: [deployment],
    recent: { items: [{ id: projected.id }, { id: current.id }] },
  };
  edit(value);
  return value;
};
const proves = (receipt, edit) =>
  provesUploadLeftover({ ...input(edit), receipt });

test('an upload-only stop proves its uploaded or response-lost candidate', () => {
  assert.equal(proves(uploadStop()), true);
  assert.equal(proves(lostResponse()), true);
  assert.equal(proves(preimageStop()), false);
});

test('an upload-only proof fails closed on any receipt mismatch', () => {
  const leg = (fields) => uploadStop(fields);
  const rejected = [
    uploadStop({}, (receipt) => (receipt.failed = false)),
    uploadStop({}, (receipt) => (receipt.verifiedAt = FINISHED)),
    uploadStop({}, (receipt) => (receipt.sha = NEXT)),
    uploadStop({}, (receipt) => delete receipt.families[FAMILY]),
    leg({ status: 'staged-and-verified' }),
    leg({ status: 'rollback-needs-reconciliation' }),
    leg({ stageDeployment: OTHER }),
    leg({ promoteDeployment: OTHER }),
    leg({ rollbackDeployment: OTHER }),
    leg({ verifiedAt: FINISHED }),
    leg({ preimage: { version: OTHER, deployment: deployment.id } }),
    leg({ preimage: { version: current.id, deployment: OTHER } }),
    leg({ candidateVersion: OTHER }),
    leg({ status: 'uploading', candidateVersion: OTHER }),
    uploadStop({}, (receipt) => {
      delete receipt.families[FAMILY].candidateVersion;
    }),
    leg({ sealSha256: 'c'.repeat(64) }),
    uploadStop({}, (receipt) => (receipt.finishedAt = '2026-12-06T12:47:05Z')),
    uploadStop({}, (receipt) => (receipt.startedAt = '2026-12-06T12:47:15Z')),
  ];
  for (const receipt of rejected) assert.equal(proves(receipt), false);
});

test('an upload-only proof fails closed on any provider mismatch', () => {
  const rejected = [
    (value) => (value.projected.number = current.number + 2),
    (value) => delete value.projected.metadata,
    (value) => (value.projected.metadata.created_on = 'not a time'),
    (value) => (value.projected.annotations['workers/tag'] = 'c'.repeat(64)),
    (value) =>
      (value.projected.annotations['workers/message'] =
        `vinext ${FAMILY} ${NEXT}`),
    (value) => (value.history = [{ ...deployment, id: OTHER }]),
    (value) => (value.recent.items = [{ id: projected.id }, { id: OTHER }]),
    (value) => (value.recent.items = [{ id: projected.id }]),
  ];
  for (const edit of rejected) assert.equal(proves(uploadStop(), edit), false);
});

test('a response-lost leftover must share the serving uploader', () => {
  const rejected = [
    (value) => (value.projected.metadata.author_id = 'someone-else'),
    (value) => delete value.projected.metadata.author_id,
    (value) => (value.projected.metadata.author_id = ''),
    (value) => {
      delete value.projected.metadata.author_id;
      delete value.current.metadata;
    },
    (value) => {
      value.projected.metadata.author_id = '';
      value.current.metadata.author_id = '';
    },
  ];
  for (const edit of rejected) {
    assert.equal(proves(lostResponse(), edit), false);
    assert.equal(proves(uploadStop(), edit), true);
  }
});

test('the secret source needs a recorded rollback or a proving receipt', async () => {
  await assert.rejects(assertSecretSource(input()), INACTIVE_SECRETS);
  await assert.rejects(
    assertSecretSource(input(), async () => [preimageStop()]),
    INACTIVE_SECRETS
  );
  await assertSecretSource(input(), async () => [preimageStop(), uploadStop()]);
});

test('snapshot adopts an upload-only leftover only with its receipt', async (t) => {
  const stopped = providerFixture(t, { baseline: serving, projected });
  await assert.rejects(
    stopped.provider.snapshot(stopped.target),
    INACTIVE_SECRETS
  );
  let loads = 0;
  const failedReceipts = onceReceipts(() => {
    loads += 1;
    return [preimageStop(), lostResponse()];
  });
  const fixture = providerFixture(t, {
    baseline: serving,
    projected,
    providerOptions: { failedReceipts },
  });
  const before = await fixture.provider.snapshot(fixture.target);
  assert.equal(before.latestId, projected.id);
  await fixture.provider.snapshot(fixture.target);
  assert.equal(loads, 1);
  assert.equal((await fixture.upload(before)).id, fixture.candidate.id);
});

function storedZip(name, text) {
  const data = Buffer.from(text);
  const file = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(file.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(file.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + file.length, 12);
  end.writeUInt32LE(local.length + file.length + data.length, 16);
  return Buffer.concat([local, file, data, central, file, end]);
}

test('failed receipts come only from trusted completed publish runs', () => {
  const REPO = { full_name: 'tutur3u/platform' };
  const PATH = '.github/workflows/web-vinext-families-publish.yaml';
  const run = (id, edit = {}) => ({
    id,
    repository: REPO,
    head_repository: REPO,
    path: PATH,
    head_branch: 'main',
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'failure',
    ...edit,
  });
  const receipts = {
    11: { ...uploadStop(), runIdentity: '11' },
    12: { ...uploadStop(), runIdentity: '12' },
    13: { ...uploadStop(), runIdentity: '99' },
    14: { ...uploadStop(), runIdentity: '14', failed: false },
    15: { ...uploadStop(), runIdentity: '15' },
    16: { ...uploadStop(), runIdentity: '16' },
  };
  const zips = Object.fromEntries(
    Object.entries(receipts).map(([id, receipt]) => [
      id,
      storedZip('vinext-publish-receipt.json', JSON.stringify(receipt)),
    ])
  );
  const runs = [
    run(10),
    run(11),
    run(12, { head_repository: { full_name: 'fork/platform' } }),
    run(13),
    run(14),
    run(15, { conclusion: 'skipped' }),
    run(16, { head_branch: 'feature' }),
  ];
  const calls = [];
  const gh = (args, options) => {
    const [, path] = args;
    calls.push(path);
    if (path.includes('/workflows/')) return { workflow_runs: runs };
    const artifact = path.match(/artifacts\/(\d+)\/zip$/u)?.[1];
    if (artifact) {
      assert.equal(options?.raw, true);
      return artifact === '15' ? zips[11] : zips[artifact];
    }
    const id = path.match(/runs\/(\d+)\/artifacts/u)[1];
    return {
      artifacts: [
        {
          id: Number(id),
          name: 'web-vinext-publish-receipt',
          expired: false,
          size_in_bytes: zips[id].length,
          digest: `sha256:${createHash('sha256').update(zips[id]).digest('hex')}`,
        },
      ],
    };
  };
  const loaded = loadFailedPublishReceipts({
    runnerTemp: tmpdir(),
    currentRunId: '10',
    gh,
  });
  assert.deepEqual(
    loaded.map(({ runIdentity }) => runIdentity),
    ['11']
  );
  assert.ok(!calls.some((path) => /runs\/(10|12|16)\//u.test(path)));
});

const TRUSTED_RUN = {
  id: 21,
  repository: { full_name: 'tutur3u/platform' },
  head_repository: { full_name: 'tutur3u/platform' },
  path: '.github/workflows/web-vinext-families-publish.yaml',
  head_branch: 'main',
  event: 'workflow_dispatch',
  status: 'completed',
};

test('each trusted-run clause rejects a run on its own', () => {
  assert.equal(trustedPublishRun(TRUSTED_RUN), true);
  assert.equal(
    trustedPublishRun({ ...TRUSTED_RUN, event: 'workflow_run' }),
    true
  );
  assert.equal(
    trustedPublishRun({
      ...TRUSTED_RUN,
      path: `${TRUSTED_RUN.path}@refs/heads/main`,
    }),
    true
  );
  const other = { full_name: 'fork/platform' };
  for (const edit of [
    { id: 'x' },
    { repository: other },
    { head_repository: other },
    { path: '.github/workflows/other.yaml' },
    { path: `${TRUSTED_RUN.path}@refs/heads/feature` },
    { head_branch: 'production' },
    { event: 'push' },
    { event: 'pull_request_target' },
    { status: 'in_progress' },
  ])
    assert.equal(trustedPublishRun({ ...TRUSTED_RUN, ...edit }), false);
});

test('a receipt artifact must be current, intact and from its own run', () => {
  const bytes = storedZip(
    'vinext-publish-receipt.json',
    JSON.stringify({ ...uploadStop(), runIdentity: '21' })
  );
  const digest = (data) =>
    `sha256:${createHash('sha256').update(data).digest('hex')}`;
  const read = (artifact = {}, served = bytes, run = TRUSTED_RUN) =>
    readPublishReceipt(run, tmpdir(), (args) =>
      args[1].endsWith('/zip')
        ? served
        : {
            artifacts: [
              {
                id: 31,
                name: 'web-vinext-publish-receipt',
                expired: false,
                size_in_bytes: bytes.length,
                digest: digest(bytes),
                ...artifact,
              },
            ],
          }
    );
  assert.equal(read().runIdentity, '21');
  const other = storedZip(
    'vinext-publish-receipt.json',
    JSON.stringify({ ...uploadStop(), runIdentity: '21', sha: NEXT })
  );
  assert.throws(() => read({ expired: true }));
  assert.throws(() => read({}, other), /artifact digest changed/u);
  assert.throws(() => read({ name: 'other' }));
  assert.throws(() => read({ size_in_bytes: 128 * 1024 }));
  assert.throws(
    () => read({}, bytes, { ...TRUSTED_RUN, id: 22 }),
    /Publish receipt run differs/u
  );
  assert.throws(
    () => read({}, bytes, { ...TRUSTED_RUN, event: 'push' }),
    /Untrusted Web publish run/u
  );
});
