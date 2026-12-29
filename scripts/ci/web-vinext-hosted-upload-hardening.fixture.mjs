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
import { cloudflareProvider } from './web-vinext-hosted-provider.mjs';
import {
  current,
  deployment,
  FAMILY,
  header,
  NEXT,
  scriptSettings,
  settingsFor,
  STAMP,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';

// Shared harness for the upload hardening tests: a real upload guard preload
// around a fake uploader subprocess and a scripted Cloudflare read API.
export const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
export const UPLOADER = '38246a71018a5eb71a5d587120d01aa0';
export const DIGEST = 'd'.repeat(64);
export const MODULE_BYTES = 'export default {};\n';
export const UPLOAD_TOOL = ['wrang', 'ler'].join('');

export function withMetadata(base, { authorId = UPLOADER, createdOn } = {}) {
  const copy = structuredClone(base);
  copy.metadata = {
    ...(authorId != null ? { author_id: authorId } : {}),
    ...(createdOn != null ? { created_on: createdOn } : {}),
  };
  return copy;
}

export function createFakeGit(dir, sha) {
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
export function retryUploadFixture(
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
    // { stdout, stderr, exit, signal }: the uploader exits before any POST.
    failure = null,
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
// Keep the real guarded dispatcher and its handler validation. Only the
// fake uploader child sees this in-memory transport, with no DNS or TLS I/O.
import tls from 'node:tls';
import { Socket } from 'node:net';
Socket.prototype.connect = () => { throw new Error('unexpected network connection'); };
tls.connect = () => {
  const socket = new Socket();
  queueMicrotask(() => socket.emit('secureConnect'));
  return socket;
};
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
          onResponseStart() { reject(new Error('unexpected response start')); },
          onResponseData() { reject(new Error('unexpected response data')); },
          onResponseEnd() { reject(new Error('unexpected response end')); },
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
  const failure = ${JSON.stringify(failure)};
  if (failure) {
    process.stdout.write(failure.stdout ?? '');
    process.stderr.write(failure.stderr ?? '');
    if (failure.signal) process.kill(process.pid, failure.signal);
    process.exit(failure.exit ?? 1);
  }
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
      const key = path === 'deployments?per_page=100' ? 'deployments' : path;
      assert.ok(replies.has(key), `Unexpected read ${path}`);
      return Response.json({ success: true, result: replies.get(key) });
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
