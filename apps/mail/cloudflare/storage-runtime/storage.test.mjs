import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { build } from 'vite';
import { mailWorkerBuiltins } from '../../src/runtime/worker-builtins-plugin.ts';
import mailConfig from '../../void.config.ts';

const app = fileURLToPath(new URL('../../', import.meta.url));
const pdfBytes = new TextEncoder().encode(
  '%PDF-1.7\n%fixture attachment\n%%EOF\n'
);

// Intentionally omits ssr.target: 'webworker' to match @cloudflare/vite-plugin's
// Worker server build, where export conditions include "browser" while legacy
// package.json#browser object remaps are not applied by Rolldown.
async function bundleWorker(outDir) {
  await build({
    configFile: false,
    root: app,
    logLevel: 'warn',
    publicDir: false,
    plugins: [
      mailWorkerBuiltins(),
      {
        name: 'mail-storage-test-worker-builtins',
        enforce: 'pre',
        resolveId(source) {
          if (source.startsWith('node:')) return { id: source, external: true };
        },
      },
    ],
    environments: { ssr: { keepProcessEnv: true } },
    ssr: {
      noExternal: true,
      resolve: {
        conditions: [
          'workerd',
          'worker',
          'bun',
          'module',
          'browser',
          'production',
        ],
      },
    },
    build: {
      ssr: fileURLToPath(new URL('./worker.mjs', import.meta.url)),
      outDir,
      emptyOutDir: true,
      minify: false,
      sourcemap: true,
      rolldownOptions: {
        platform: 'neutral',
        output: { entryFileNames: 'worker.mjs' },
      },
    },
  });
}

test('Mail streams R2 and legacy S3 attachments from workerd without node-only stubs', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'mail-storage-workerd-'));
  let worker;
  try {
    await bundleWorker(scratch);
    const emitted = await readFile(join(scratch, 'worker.mjs'), 'utf8');
    assert.doesNotMatch(
      emitted,
      /Symbol\.for\s*\(\s*(['"`])node-only\1\s*\)/u,
      'emitted Worker bundle must not retain AWS SDK node-only browser stubs'
    );

    const requests = [];
    const { compatibility_date, compatibility_flags } = mailConfig.cloudflare;
    worker = new Miniflare(
      convertV4MiniflareOptions({
        name: 'mail-storage-runtime-test',
        modules: [{ type: 'ESModule', path: join(scratch, 'worker.mjs') }],
        modulesRoot: scratch,
        compatibilityDate: compatibility_date,
        compatibilityFlags: compatibility_flags,
        bindings: {
          MAIL_R2_ACCOUNT_ID: 'fixture-account',
          MAIL_R2_ACCESS_KEY_ID: 'fixture-r2-access-key',
          MAIL_R2_SECRET_ACCESS_KEY: 'fixture-r2-secret-key',
          MAIL_R2_ENDPOINT: 'https://r2.example.test',
          AWS_ACCESS_KEY_ID: 'fixture-s3-access-key',
          AWS_SECRET_ACCESS_KEY: 'fixture-s3-secret-key',
          MAIL_SES_REGION: 'us-east-1',
        },
        host: '127.0.0.1',
        port: 0,
        async outboundService(request) {
          const url = new URL(request.url);
          requests.push({
            auth: request.headers.get('authorization'),
            host: url.hostname,
            method: request.method,
            pathname: url.pathname,
            range: request.headers.get('range'),
          });
          if (
            url.hostname === 'mail-fixture.r2.example.test' ||
            url.hostname === 'r2.example.test' ||
            url.hostname === 'mail-fixture.s3.us-east-1.amazonaws.com'
          ) {
            const range = request.headers.get('range');
            if (range === 'bytes=0-7') {
              return new Response(pdfBytes.subarray(0, 8), {
                status: 206,
                headers: {
                  'Content-Length': '8',
                  'Content-Range': `bytes 0-7/${pdfBytes.length}`,
                  'Content-Type': 'application/pdf',
                },
              });
            }
            return new Response(pdfBytes, {
              status: 200,
              headers: {
                'Content-Length': String(pdfBytes.length),
                'Content-Type': 'application/pdf',
              },
            });
          }
          return new Response('unexpected host', { status: 599 });
        },
      })
    );

    const streamRes = await worker.dispatchFetch(
      'https://mail.example.test/?provider=r2&key=attachments%2FEduFest2026-Info%5BVN-ENG%5D.pdf'
    );
    assert.equal(streamRes.status, 200);
    assert.equal(streamRes.headers.get('content-type'), 'application/pdf');
    assert.deepEqual(new Uint8Array(await streamRes.arrayBuffer()), pdfBytes);

    const rangeRes = await worker.dispatchFetch(
      'https://mail.example.test/?provider=r2&key=attachments%2F58723-VP5WXTC8JR.pdf',
      { headers: { Range: 'bytes=0-7' } }
    );
    assert.equal(rangeRes.status, 206);
    assert.equal(
      rangeRes.headers.get('content-range'),
      `bytes 0-7/${pdfBytes.length}`
    );
    assert.deepEqual(
      new Uint8Array(await rangeRes.arrayBuffer()),
      pdfBytes.subarray(0, 8)
    );

    const s3Res = await worker.dispatchFetch(
      'https://mail.example.test/?provider=s3&mode=read&key=legacy%2Fraw.eml'
    );
    assert.equal(s3Res.status, 200);
    assert.deepEqual(new Uint8Array(await s3Res.arrayBuffer()), pdfBytes);

    assert.equal(requests.length, 3);
    assert.ok(
      requests.every((entry) => entry.auth?.startsWith('AWS4-HMAC-SHA256 '))
    );
  } finally {
    try {
      await worker?.dispose();
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
});
