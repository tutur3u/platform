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

function runCleanup(
  t,
  args,
  { link = VALID_PROJECT_REF, statuses = [], key = 'sb_secret_fixture' } = {}
) {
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
  const result = statuses.shift() ?? 404;
  return typeof result === 'number'
    ? new Response(null, { status: result })
    : new Response(result.body, { status: result.status });
};
`
  );
  return spawnSync(process.execPath, ['--import', stub, cleanup, ...args], {
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      PATH: '/usr/bin:/bin',
      FIXTURE_STORAGE_STATUSES: JSON.stringify(statuses),
      SUPABASE_SERVICE_KEY: key,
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

test('storage cleanup handles the bucket-not-found body at HTTP 400', (t) => {
  const taggedMissing = {
    status: 400,
    body: JSON.stringify({
      code: 'NoSuchBucket',
      error: 'Bucket not found',
      message: 'Bucket not found',
    }),
  };
  const legacyMissing = {
    status: 400,
    body: JSON.stringify({
      statusCode: '404',
      error: 'Bucket not found',
      message: 'Bucket not found',
    }),
  };
  const result = runCleanup(t, ['--project-ref', VALID_PROJECT_REF], {
    statuses: [taggedMissing, 200, legacyMissing, 200, 200],
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(
    result.stdout,
    /fixture request DELETE .*\/bucket\/avatars/
  );
  assert.match(
    result.stdout,
    /fixture request DELETE .*\/bucket\/support_inquiries/
  );
  assert.match(result.stdout, /cleanup complete/);
});

test('other HTTP 400 responses still stop storage cleanup before reset', (t) => {
  for (const body of [
    '<html>Bad Request</html>',
    JSON.stringify({ code: 'InvalidRequest', message: 'Bucket not found' }),
    JSON.stringify({ statusCode: '404', error: 'not_found' }),
  ]) {
    for (const phase of ['empty', 'delete']) {
      const bad = { status: 400, body };
      const result = runCleanup(t, ['--project-ref', VALID_PROJECT_REF], {
        statuses: phase === 'empty' ? [bad] : [200, bad],
      });
      assert.ifError(result.error);
      assert.notEqual(result.status, 0);
      assert.match(
        result.stderr,
        new RegExp('could not ' + phase + ' avatars \\(HTTP 400\\)')
      );
      assert.doesNotMatch(result.stdout, /support_inquiries|cleanup complete/);
    }
  }
});

function roleFixture(role) {
  const payload = Buffer.from(JSON.stringify({ role })).toString('base64url');
  return ['fixture', payload, 'signature'].join('.');
}

test('only service-role keys can treat a missing-bucket HTTP 400 as idempotent', (t) => {
  const missing = {
    status: 400,
    body: JSON.stringify({ code: 'NoSuchBucket' }),
  };
  const args = ['--project-ref', VALID_PROJECT_REF];
  const service = runCleanup(t, args, {
    key: roleFixture('service_role'),
    statuses: [missing],
  });
  assert.ifError(service.error);
  assert.equal(service.status, 0, service.stderr);

  for (const key of ['sb_publishable_fixture', roleFixture('anon')]) {
    for (const [statuses, phase] of [
      [[missing], 'empty'],
      [[200, missing], 'delete'],
    ]) {
      const refused = runCleanup(t, args, { key, statuses });
      assert.ifError(refused.error);
      assert.notEqual(refused.status, 0);
      assert.match(
        refused.stderr,
        new RegExp('could not ' + phase + ' avatars \\(HTTP 400\\)')
      );
      assert.doesNotMatch(refused.stdout, /support_inquiries|cleanup complete/);
    }
  }
});
