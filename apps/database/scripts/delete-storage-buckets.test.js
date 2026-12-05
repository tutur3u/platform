import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildSupabaseStorageAdminUrl,
  emptyBucket,
  parseProjectRef,
} from './delete-storage-buckets.js';

const VALID_PROJECT_REF = 'abcdefghijklmnopqrst';

test('parseProjectRef accepts canonical Supabase project refs', () => {
  assert.deepEqual(parseProjectRef(` ${VALID_PROJECT_REF}\n`), {
    ok: true,
    projectRef: VALID_PROJECT_REF,
  });
});

test('parseProjectRef rejects hostnames and path-like refs', () => {
  assert.deepEqual(parseProjectRef('evil.example/path'), {
    message:
      'Supabase project ref must be exactly 20 lowercase letters or digits.',
    ok: false,
  });
});

test('buildSupabaseStorageAdminUrl only targets Supabase project hosts', () => {
  assert.equal(
    buildSupabaseStorageAdminUrl(VALID_PROJECT_REF, '/bucket/avatars/empty'),
    `https://${VALID_PROJECT_REF}.supabase.co/storage/v1/bucket/avatars/empty`
  );
});

test('emptyBucket rejects invalid refs before sending service-role headers', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;

  globalThis.fetch = async () => {
    fetchCalled = true;
    return new Response(null, { status: 200 });
  };

  try {
    await assert.rejects(
      emptyBucket('evil.example/path', 'service-role-secret', 'avatars'),
      /Supabase project ref must be exactly 20 lowercase letters or digits\./u
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('emptyBucket sends service-role headers only to the validated Supabase URL', async () => {
  const originalFetch = globalThis.fetch;
  let call = null;

  globalThis.fetch = async (url, init) => {
    call = { init, url };
    return new Response(null, { status: 200 });
  };

  try {
    const response = await emptyBucket(
      VALID_PROJECT_REF,
      'service-role-secret',
      'support_inquiries'
    );

    assert.equal(response.status, 200);
    assert.equal(
      call.url,
      `https://${VALID_PROJECT_REF}.supabase.co/storage/v1/bucket/support_inquiries/empty`
    );
    assert.equal(call.init.headers.apikey, 'service-role-secret');
    assert.equal(call.init.headers.Authorization, 'Bearer service-role-secret');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function runCleanup(t, args, { link = VALID_PROJECT_REF, statuses = [] } = {}) {
  const root = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), 'storage-reset-fixture-'))
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scriptDir = path.join(root, 'scripts');
  const linkDir = path.join(root, 'supabase', '.temp');
  mkdirSync(scriptDir);
  mkdirSync(linkDir, { recursive: true });
  writeFileSync(path.join(linkDir, 'project-ref'), link);
  const cleanup = path.join(scriptDir, 'delete-storage-buckets.mjs');
  copyFileSync(
    new URL('./delete-storage-buckets.js', import.meta.url),
    cleanup
  );
  const stub = path.join(root, 'mock-fetch.mjs');
  writeFileSync(
    stub,
    `
const statuses = JSON.parse(process.env.FIXTURE_STORAGE_STATUSES);
globalThis.fetch = async (url, { method }) => {
  const { hostname, pathname } = new URL(url);
  console.log('fixture request', method, hostname, pathname);
  return new Response(null, { status: statuses.shift() ?? 404 });
};
`
  );
  return spawnSync(process.execPath, ['--import', stub, cleanup, ...args], {
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      PATH: '/usr/bin:/bin',
      FIXTURE_STORAGE_STATUSES: JSON.stringify(statuses),
      SUPABASE_SERVICE_KEY: 'storage-fixture-key',
    },
  });
}

test('standalone cleanup rejects missing and invalid project refs before storage', (t) => {
  for (const args of [[], ['--project-ref', 'invalid.example']]) {
    const result = runCleanup(t, args);
    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /requires an explicit valid --project-ref/);
    assert.doesNotMatch(result.stdout, /fixture request/);
  }
});

test('standalone cleanup rejects a mismatched link before storage', (t) => {
  const result = runCleanup(t, ['--project-ref', VALID_PROJECT_REF], {
    link: 'tsrqponmlkjihgfedcba',
  });
  assert.ifError(result.error);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /linked project changed/);
  assert.doesNotMatch(result.stdout, /fixture request/);
});

test('storage cleanup exits nonzero immediately when emptying fails', (t) => {
  const result = runCleanup(t, ['--project-ref', VALID_PROJECT_REF], {
    statuses: [503],
  });
  assert.ifError(result.error);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /could not empty avatars \(HTTP 503\)/);
  assert.match(
    result.stdout,
    /fixture request POST .*\/bucket\/avatars\/empty/
  );
  assert.doesNotMatch(
    result.stdout,
    /fixture request DELETE|support_inquiries|cleanup complete/
  );
});

test('storage cleanup exits nonzero immediately when deleting fails', (t) => {
  const result = runCleanup(t, ['--project-ref', VALID_PROJECT_REF], {
    statuses: [200, 409],
  });
  assert.ifError(result.error);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /could not delete avatars \(HTTP 409\)/);
  assert.match(result.stdout, /fixture request DELETE .*\/bucket\/avatars/);
  assert.doesNotMatch(result.stdout, /support_inquiries|cleanup complete/);
});

test('storage cleanup skips missing buckets during emptying or deletion', (t) => {
  const result = runCleanup(t, ['--project-ref', VALID_PROJECT_REF], {
    statuses: [404, 200, 404, 200, 200],
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /cleanup complete/);
  const requests = [
    ...result.stdout.matchAll(/fixture request (POST|DELETE) (\S+) (\S+)/g),
  ];
  assert.deepEqual(
    requests.map(([, method, hostname, route]) => [method, hostname, route]),
    [
      [
        'POST',
        VALID_PROJECT_REF + '.supabase.co',
        '/storage/v1/bucket/avatars/empty',
      ],
      [
        'POST',
        VALID_PROJECT_REF + '.supabase.co',
        '/storage/v1/bucket/support_inquiries/empty',
      ],
      [
        'DELETE',
        VALID_PROJECT_REF + '.supabase.co',
        '/storage/v1/bucket/support_inquiries',
      ],
      [
        'POST',
        VALID_PROJECT_REF + '.supabase.co',
        '/storage/v1/bucket/time_tracking_requests/empty',
      ],
      [
        'DELETE',
        VALID_PROJECT_REF + '.supabase.co',
        '/storage/v1/bucket/time_tracking_requests',
      ],
    ]
  );
});
