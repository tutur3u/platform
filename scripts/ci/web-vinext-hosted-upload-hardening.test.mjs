import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cloudflareProvider } from './web-vinext-hosted-provider.mjs';
import {
  current,
  deployment,
  FAMILY,
  header,
  leftover,
  NEXT,
  ORPHAN,
  scriptSettings,
  settingsFor,
  STAMP,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';
import { publishFamilies } from './web-vinext-hosted-publish.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const UPLOADER = '38246a71018a5eb71a5d587120d01aa0';
const DIGEST = 'd'.repeat(64);
const MODULE_BYTES = 'export default {};\n';
const UPLOAD_TOOL = ['wrang', 'ler'].join('');

function withMetadata(base, { authorId = UPLOADER, createdOn } = {}) {
  const copy = structuredClone(base);
  copy.metadata = {
    ...(authorId != null ? { author_id: authorId } : {}),
    ...(createdOn != null ? { created_on: createdOn } : {}),
  };
  return copy;
}

function classifyFixture(t, { snapshotError, uploadError } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'vinext-classify-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const receiptPath = join(root, 'receipt.json');
  const directory = join(root, 'work');
  mkdirSync(directory, { mode: 0o700 });
  const plan = {
    sha: NEXT,
    runId: '47752817153',
    targets: [{ family: 'api-core', digest: DIGEST, seal: { sha: NEXT } }],
  };
  const provider = {
    snapshot: async () => {
      if (snapshotError) throw snapshotError;
      return {
        deployment,
        version: { id: 'preimage', annotations: {} },
        sha: 'c'.repeat(40),
      };
    },
    upload: async () => {
      if (uploadError) throw uploadError;
      return { id: 'candidate', annotations: {} };
    },
    assign: async () => assert.fail('must not assign after earlier failure'),
    parity: async () => {},
    verifyActive: async () => {},
    smoke: async () => {},
  };
  return {
    execute: () =>
      publishFamilies(plan, {
        provider,
        directory,
        receiptPath,
        checkPin: () => {},
        runIdentity: '47753540219',
      }),
    receipt: () => JSON.parse(readFileSync(receiptPath, 'utf8')),
  };
}

function createFakeGit(dir, sha) {
  const binDir = join(dir, 'fake-bin');
  mkdirSync(binDir, { recursive: true });
  const gitPath = join(binDir, 'git');
  writeFileSync(
    gitPath,
    `#!/bin/sh\nprintf '%s\\trefs/heads/production\\n' "${sha}"\n`,
    { mode: 0o755 }
  );
  chmodSync(gitPath, 0o755);
  return binDir;
}

// End-to-end harness: runs real upload-guard preload + simulated retryOnAPIFailure.
function retryUploadFixture(
  t,
  {
    committed = true,
    retryOnFailure = true,
    sendVersionRequest = true,
    emitOutdir = true,
    outdirBytes = MODULE_BYTES,
    liveModuleBytes = MODULE_BYTES,
    baseline = withMetadata(current, {
      createdOn: '2026-12-06T14:47:48.000Z',
    }),
    projected = baseline,
    mutateCandidate,
    mutateAfterUpload,
    lag404Once = false,
    moveLatestDuringContentRead = false,
    moveActiveAfterUpload = false,
    moveActiveDuringContentRead = false,
    providerOptions = {},
  } = {}
) {
  const dir = mkdtempSync(join(tmpdir(), 'vinext-upload-hardening-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output/v1/workers/default');
  const assets = join(output, 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, '_headers'), header(NEXT));
  writeFileSync(
    join(output, 'worker.config.json'),
    JSON.stringify({
      name: `tuturuuu-web-vinext-${FAMILY}`,
      compatibilityDate: '2026-11-01',
      compatibilityFlags: ['global_fetch_strictly_public', 'nodejs_compat'],
      assets: {
        htmlHandling: 'none',
        notFoundHandling: 'none',
        runWorkerFirst: ['/*'],
      },
      env: {
        [STAMP]: { type: 'text', value: NEXT.slice(0, 12) },
        SITE: { type: 'text', value: 'https://tuturuuu.com' },
        ASSETS: { type: 'assets' },
      },
    })
  );

  const target = {
    family: FAMILY,
    dir,
    digest: DIGEST,
    seal: {
      sha: NEXT,
      assetsDir: 'output/v1/workers/default/assets',
      files: {
        'output/v1/workers/default/bundle/index.mjs': {
          sha256: sha256(MODULE_BYTES),
        },
      },
    },
  };

  const candidate = withMetadata(
    version(
      '00000000-0000-4000-8000-000000000003',
      projected.number + 1,
      NEXT,
      {
        'workers/message': `vinext ${FAMILY} ${NEXT}`,
        'workers/tag': DIGEST,
        'workers/triggered_by': 'version_upload',
      }
    ),
    { authorId: UPLOADER }
  );

  const toolDir = join(dir, 'node_modules', UPLOAD_TOOL);
  const uploader = join(dir, 'retry-uploader.mjs');
  const attemptsFile = join(dir, 'attempts.count');
  const committedAtFile = join(dir, 'committed-at.txt');
  mkdirSync(toolDir, { recursive: true });
  writeFileSync(join(toolDir, 'package.json'), '{"version":"4.152.0"}');

  writeFileSync(
    uploader,
    `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const output = process.argv[process.argv.indexOf('--outdir') + 1];
if (${JSON.stringify(emitOutdir)}) {
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'index.mjs'), ${JSON.stringify(outdirBytes)});
}
const attemptsPath = ${JSON.stringify(attemptsFile)};
const committedAtPath = ${JSON.stringify(committedAtFile)};
const dispatcher = globalThis[Symbol.for('undici.globalDispatcher.1')];
const uploadPath = '/client/v4/accounts/${ACCOUNT}/workers/scripts/tuturuuu-web-vinext-${FAMILY}/versions?bindings_inherit=strict';
function dispatchOnce() {
  return new Promise((_resolve, reject) => {
    try {
      dispatcher.dispatch(
        { origin: 'https://api.cloudflare.com', path: uploadPath, method: 'POST', blocking: false },
        {
          onRequestStart(controller) {
            let count = 0;
            try { count = Number(readFileSync(attemptsPath, 'utf8')); } catch {}
            writeFileSync(attemptsPath, String(count + 1));
            if (${JSON.stringify(committed)}) writeFileSync(committedAtPath, new Date().toISOString());
            controller.abort(new TypeError('simulated post-commit dropped response'));
          },
          onResponseError(_controller, err) { reject(err); },
          onError(err) { reject(err); },
        }
      );
    } catch (err) { reject(err); }
  });
}
async function retryOnAPIFailure(action, attempts = 3) {
  try { return await action(); } catch (err) {
    if (!(err instanceof TypeError) || attempts <= 1) throw err;
    return retryOnAPIFailure(action, attempts - 1);
  }
}
if (${JSON.stringify(sendVersionRequest)}) {
  await (${JSON.stringify(retryOnFailure)} ? retryOnAPIFailure(dispatchOnce, 3) : dispatchOnce());
} else {
  if (${JSON.stringify(committed)}) writeFileSync(committedAtPath, new Date().toISOString());
  throw new Error('failed before version upload');
}
`
  );

  const versions = (...ids) => ({ items: ids.map((id) => ({ id })) });
  const movedDeployments = {
    deployments: [
      {
        id: '00000000-0000-4000-8000-0000000000d9',
        versions: [{ version_id: baseline.id, percentage: 100 }],
      },
    ],
  };
  const beforeUpload = new Map([
    ['deployments', { deployments: [deployment] }],
    [`versions/${baseline.id}`, baseline],
    [`versions/${projected.id}`, projected],
    ['versions?per_page=1', versions(projected.id)],
    ['versions?per_page=2', versions(projected.id, baseline.id)],
    ['settings', settingsFor(projected)],
    ['script-settings', scriptSettings],
  ]);

  let lagRemaining = lag404Once ? 1 : 0;
  let contentReadDone = false;
  let afterUploadBuilt = null;
  const reads = [];

  function getAfterUpload() {
    if (!afterUploadBuilt) {
      if (existsSync(committedAtFile)) {
        candidate.metadata.created_on = readFileSync(
          committedAtFile,
          'utf8'
        ).trim();
      }
      mutateCandidate?.(candidate);
      afterUploadBuilt = new Map([
        ...beforeUpload,
        [`versions/${candidate.id}`, candidate],
        ['versions?per_page=1', versions(candidate.id)],
        ['versions?per_page=2', versions(candidate.id, projected.id)],
        ['settings', settingsFor(candidate)],
      ]);
      if (moveActiveAfterUpload) {
        afterUploadBuilt.set('deployments', movedDeployments);
      }
      mutateAfterUpload?.(afterUploadBuilt, { candidate, versions });
    }
    return afterUploadBuilt;
  }

  const provider = cloudflareProvider({
    ...providerOptions,
    token: 'test-token',
    [UPLOAD_TOOL]: uploader,
    fetcher: async (url, init) => {
      assert.equal(init.method ?? 'GET', 'GET');
      const prefix = `/workers/scripts/tuturuuu-web-vinext-${FAMILY}/`;
      const req = new URL(url);
      const path = req.pathname.split(prefix)[1] + req.search;
      reads.push(path);
      if (path === 'content/v2') {
        contentReadDone = true;
        const form = new FormData();
        form.set('index.mjs', new Blob([liveModuleBytes]), 'index.mjs');
        return new Response(form);
      }
      const isCommitted = existsSync(committedAtFile);
      const replies = isCommitted ? getAfterUpload() : beforeUpload;
      if (
        isCommitted &&
        path === `versions/${candidate.id}` &&
        lagRemaining > 0
      ) {
        lagRemaining -= 1;
        return Response.json(
          { success: false, errors: [{ code: 100146, message: 'not ready' }] },
          { status: 404 }
        );
      }
      if (
        isCommitted &&
        contentReadDone &&
        moveLatestDuringContentRead &&
        path === 'versions?per_page=1'
      ) {
        return Response.json({
          success: true,
          result: versions('00000000-0000-4000-8000-000000000099'),
        });
      }
      if (
        isCommitted &&
        contentReadDone &&
        moveActiveDuringContentRead &&
        path === 'deployments'
      ) {
        return Response.json({ success: true, result: movedDeployments });
      }
      assert.ok(replies.has(path), `Unexpected read ${path}`);
      return Response.json({ success: true, result: replies.get(path) });
    },
  });

  const binDir = createFakeGit(dir, NEXT);

  async function upload(before) {
    const cwd = process.cwd();
    const savedPath = process.env.PATH;
    process.chdir(dir);
    process.env.PATH = `${binDir}:${savedPath}`;
    try {
      return await provider.upload(target, before, dir);
    } finally {
      process.chdir(cwd);
      process.env.PATH = savedPath;
    }
  }

  return {
    dir,
    provider,
    target,
    candidate,
    upload,
    attempts: () =>
      existsSync(attemptsFile)
        ? Number(readFileSync(attemptsFile, 'utf8').trim())
        : 0,
    hasLedger: () => existsSync(join(dir, 'upload.ledger')),
    hasRetryBlocked: () => existsSync(join(dir, 'upload.ledger.retry-blocked')),
    reads: () => [...reads],
  };
}

test('FAILURE_CHECKS classifies upload, candidate, and provider errors instead of unclassified', async (t) => {
  const cases = [
    [
      'Version upload failed; inspect provider state before retry',
      'upload-command',
      'uploading',
    ],
    [
      'Version upload retry blocked; inspect provider state before retry',
      'upload-retry-blocked',
      'uploading',
    ],
    ['Missing unique scoped upload receipt', 'upload-receipt', 'uploading'],
    [
      'Uploaded module bytes differ from seal',
      'upload-module-bytes',
      'uploading',
    ],
    ['Version binding parity failed', 'candidate-bindings', 'uploading'],
    ['Version runtime parity failed', 'candidate-runtime', 'uploading'],
    ['Version script parity failed', 'candidate-script', 'uploading'],
    ['Version annotations differ', 'candidate-annotations', 'uploading'],
    [
      'Cloudflare did not confirm the operation',
      'provider-unconfirmed',
      'reading-preimage',
    ],
    [
      'Cloudflare request transport failed',
      'provider-transport',
      'reading-preimage',
    ],
  ];
  for (const [message, expectedCheck, phase] of cases) {
    const f = classifyFixture(
      t,
      phase === 'uploading'
        ? { uploadError: new Error(message) }
        : { snapshotError: new Error(message) }
    );
    await assert.rejects(f.execute());
    const evidence = f.receipt().families['api-core'];
    assert.equal(evidence.failurePhase, phase, message);
    assert.equal(evidence.failureCheck, expectedCheck, message);
  }
});

test('request() wraps raw fetcher transport and JSON body errors without leaking details', async (t) => {
  const target = { family: FAMILY, seal: { sha: NEXT } };
  const transportProvider = cloudflareProvider({
    token: 'super-secret-cf-token',
    fetcher: async () => {
      throw new TypeError(
        'fetch failed: https://api.cloudflare.com/client/v4/secret?tok=super-secret-cf-token',
        { cause: new Error('ECONNRESET 198.51.100.10') }
      );
    },
  });
  await assert.rejects(transportProvider.snapshot(target), (error) => {
    assert.equal(error.message, 'Cloudflare request transport failed');
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(
      String(error.stack ?? '') + error.message,
      /super-secret-cf-token|ECONNRESET|198\.51\.100\.10/u
    );
    return true;
  });

  const truncatedProvider = cloudflareProvider({
    token: 'super-secret-cf-token',
    fetcher: async () => ({
      ok: true,
      json: () =>
        Promise.reject(new TypeError('terminated: super-secret-cf-token')),
    }),
  });
  await assert.rejects(truncatedProvider.snapshot(target), (error) => {
    assert.equal(error.message, 'Cloudflare request transport failed');
    assert.equal(error.cause, undefined);
    return true;
  });

  const f = classifyFixture(t, {
    snapshotError: new Error('Cloudflare request transport failed'),
  });
  await assert.rejects(f.execute());
  assert.equal(
    f.receipt().families['api-core'].failureCheck,
    'provider-transport'
  );
});

test('upload-guard keeps single-shot enforcement on retryOnAPIFailure and reconciles a proven post-commit candidate', async (t) => {
  const f = retryUploadFixture(t, { committed: true, retryOnFailure: true });
  const uploaded = await f.upload(await f.provider.snapshot(f.target));
  assert.equal(uploaded.id, f.candidate.id);
  assert.deepEqual(
    [f.attempts(), f.hasLedger(), f.hasRetryBlocked()],
    [1, true, true]
  );
});

test('lost-response reconciliation handles 404/100146 lag and stacking on a proven F-1154 leftover', async (t) => {
  const lag = retryUploadFixture(t, {
    committed: true,
    retryOnFailure: true,
    lag404Once: true,
  });
  const uploadedLag = await lag.upload(await lag.provider.snapshot(lag.target));
  assert.equal(uploadedLag.id, lag.candidate.id);
  assert.equal(lag.attempts(), 1);

  const prior = withMetadata(current, {
    createdOn: '2026-12-06T14:47:48.000Z',
  });
  const priorLeftover = withMetadata(leftover(), {
    authorId: UPLOADER,
    createdOn: '2026-12-07T05:06:02.085Z',
  });
  const receipt = {
    sha: ORPHAN,
    startedAt: '2026-12-07T05:05:47.970Z',
    finishedAt: '2026-12-07T05:06:05.552Z',
    failed: true,
    families: {
      [FAMILY]: {
        sealSha256: priorLeftover.annotations['workers/tag'],
        status: 'uploading',
        preimage: { version: prior.id, deployment: deployment.id },
      },
    },
  };
  const stacked = retryUploadFixture(t, {
    committed: true,
    retryOnFailure: true,
    baseline: prior,
    projected: priorLeftover,
    providerOptions: { failedReceipts: async () => [receipt] },
  });
  const uploadedStacked = await stacked.upload(
    await stacked.provider.snapshot(stacked.target)
  );
  assert.equal(uploadedStacked.id, stacked.candidate.id);
  assert.equal(uploadedStacked.number, priorLeftover.number + 1);
  assert.equal(stacked.attempts(), 1);
});

test('blocked retry with no committed version fails closed as upload-retry-blocked', async (t) => {
  const f = retryUploadFixture(t, { committed: false, retryOnFailure: true });
  const before = await f.provider.snapshot(f.target);
  await assert.rejects(
    f.upload(before),
    /^Error: Version upload retry blocked; inspect provider state before retry$/u
  );
  assert.equal(f.attempts(), 1);
  assert.equal(f.hasLedger(), true);
  assert.equal(f.hasRetryBlocked(), true);
  assert.equal(
    f.reads().filter((p) => p === `versions/${current.id}`).length,
    1
  );

  const single = retryUploadFixture(t, {
    committed: false,
    retryOnFailure: false,
  });
  const beforeSingle = await single.provider.snapshot(single.target);
  await assert.rejects(
    single.upload(beforeSingle),
    /^Error: Version upload failed; inspect provider state before retry$/u
  );
  assert.deepEqual(
    [single.attempts(), single.hasLedger(), single.hasRetryBlocked()],
    [1, true, false]
  );
});

test('lost-response reconciliation fails closed on any provenance, timing, uploader, parity, or live module violation', async (t) => {
  const failureCases = [
    [
      'missing ledger (subprocess never attempted POST /versions)',
      {
        sendVersionRequest: false,
        committed: true,
        expectMessage:
          /Version upload failed; inspect provider state before retry/u,
      },
    ],
    ['missing outdir', { emitOutdir: false }],
    [
      'tampered outdir module bytes',
      {
        outdirBytes: 'export default { tampered: true };\n',
        expectMessage: /Uploaded module bytes differ from seal/u,
      },
    ],
    [
      'missing candidate author_id',
      { mutateCandidate: (c) => delete c.metadata.author_id },
    ],
    [
      'empty candidate author_id',
      { mutateCandidate: (c) => (c.metadata.author_id = '') },
    ],
    [
      'non-string candidate author_id',
      { mutateCandidate: (c) => (c.metadata.author_id = [UPLOADER]) },
    ],
    [
      'foreign candidate author_id',
      { mutateCandidate: (c) => (c.metadata.author_id = 'f'.repeat(32)) },
    ],
    [
      'missing serving author_id',
      {
        baseline: withMetadata(current, {
          authorId: null,
          createdOn: '2026-12-06T14:47:48.000Z',
        }),
      },
    ],
    [
      'missing candidate created_on',
      { mutateCandidate: (c) => delete c.metadata.created_on },
    ],
    [
      'invalid candidate created_on',
      { mutateCandidate: (c) => (c.metadata.created_on = 'not-a-timestamp') },
    ],
    [
      'created_on before upload window',
      {
        mutateCandidate: (c) =>
          (c.metadata.created_on = '2020-01-01T00:00:00.000Z'),
      },
    ],
    [
      'created_on after upload window',
      {
        mutateCandidate: (c) =>
          (c.metadata.created_on = '2099-01-01T00:00:00.000Z'),
      },
    ],
    [
      'wrong candidate version number',
      { mutateCandidate: (c) => (c.number += 1) },
    ],
    [
      'intervening upload in versions?per_page=2',
      {
        mutateAfterUpload: (map, { candidate, versions }) => {
          map.set(
            'versions?per_page=2',
            versions(candidate.id, '00000000-0000-4000-8000-000000000088')
          );
        },
      },
    ],
    [
      'wrong sealSha256 tag',
      {
        mutateCandidate: (c) => (c.annotations['workers/tag'] = 'e'.repeat(64)),
      },
    ],
    [
      'wrong build message',
      {
        mutateCandidate: (c) =>
          (c.annotations['workers/message'] = `vinext ${FAMILY} ${ORPHAN}`),
      },
    ],
    [
      'binding drift',
      {
        mutateCandidate: (c) =>
          c.resources.bindings.push({ name: 'EXTRA', type: 'secret_text' }),
      },
    ],
    [
      'public settings drift',
      {
        mutateAfterUpload: (map) => {
          const settings = structuredClone(map.get('settings'));
          settings.usage_model = 'unbound';
          map.set('settings', settings);
        },
      },
    ],
    [
      'live content/v2 module bytes differ from seal',
      { liveModuleBytes: 'export default { evil: true };\n' },
    ],
    [
      'latest moved during content/v2 readback',
      { moveLatestDuringContentRead: true },
    ],
    [
      'active deployment moved during upload',
      {
        moveActiveAfterUpload: true,
        assertAfter: (fx) =>
          assert.equal(
            fx.reads().includes(`versions/${fx.candidate.id}`),
            false
          ),
      },
    ],
    [
      'active deployment moved during content/v2 readback',
      { moveActiveDuringContentRead: true },
    ],
  ];

  for (const [label, opts] of failureCases) {
    const f = retryUploadFixture(t, {
      committed: true,
      retryOnFailure: true,
      ...opts,
    });
    const before = await f.provider.snapshot(f.target);
    await assert.rejects(
      f.upload(before),
      opts.expectMessage ??
        /Version upload retry blocked; inspect provider state before retry/u,
      `expected fail-closed rejection for: ${label}`
    );
    opts.assertAfter?.(f);
  }
});
