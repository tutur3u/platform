import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { emittedManifest } from './wave1-cf-publisher.mjs';
import {
  compareUploadedModules,
  createModuleNameScanner,
  moduleReadLimit,
  readUploadedModuleNames,
  uploadedModulesUrl,
} from './wave1-uploaded-modules.mjs';

const manifest = {
  mainModule: 'index.js',
  modules: {
    'index.js': { type: 'esm' },
    'rsc/bridge-api.js': { type: 'esm' },
    'chunks/a.mjs': { type: 'esm' },
  },
};
const secret = 'Y29udGVudC1ib2R5'.repeat(64);

function listing(names, { mainModule = 'index.js', extra = {} } = {}) {
  return JSON.stringify({
    success: true,
    errors: [],
    result: {
      id: 'v',
      main_module: mainModule,
      bindings: [{ name: 'NOT_A_MODULE', type: 'plain_text' }],
      modules: names.map((name) => ({
        name,
        content_type: 'application/javascript+module',
        content_base64: secret,
      })),
      ...extra,
    },
  });
}

// Streams `body` in small chunks, optionally cut short.
function streamed(body, { chunk = 7, cutAt, status = 200, length } = {}) {
  const bytes = new TextEncoder().encode(body);
  const end = cutAt ?? bytes.length;
  return async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < end; i += chunk)
            controller.enqueue(bytes.slice(i, Math.min(i + chunk, end)));
          controller.close();
        },
      }),
      {
        status,
        headers:
          length === undefined ? {} : { 'content-length': String(length) },
      }
    );
}

const measurements = { script: { bytes: 64 * 1024, moduleCount: 3 } };

function compare(fetcher, { sleep = async () => {} } = {}) {
  const record = {
    state: 'uploaded-version',
    versionId: '22222222-2222-2222-2222-222222222222',
    measurements,
  };
  const saves = [];
  return {
    record,
    saves,
    run: () =>
      compareUploadedModules({
        record,
        save: () => saves.push(JSON.stringify(record)),
        manifest,
        accountId: 'a'.repeat(32),
        worker: 'tuturuuu-finance',
        token: 'deploy',
        fetcher,
        sleep,
      }),
  };
}

const all = Object.keys(manifest.modules);

test('a matching upload passes and records names only', async () => {
  const c = compare(streamed(listing(all)));
  await c.run();
  assert.equal(c.record.moduleCompare.state, 'match');
  assert.deepEqual(c.record.moduleCompare.onlySealed, []);
  assert.deepEqual(c.record.moduleCompare.onlyUploaded, []);
  assert.equal(c.record.state, 'uploaded-version');
  for (const saved of c.saves) assert.ok(!saved.includes(secret));
});

for (const [name, names, message, field, expected] of [
  [
    'a dropped module graph',
    ['index.js', 'chunks/a.mjs'],
    /1 only sealed, 0 only uploaded/,
    'onlySealed',
    ['rsc/bridge-api.js'],
  ],
  [
    'an extra module',
    [...all, 'stray.js'],
    /0 only sealed, 1 only uploaded/,
    'onlyUploaded',
    ['stray.js'],
  ],
  [
    'a repeated module',
    [...all, './index.js'],
    /1 repeated/,
    'duplicates',
    ['index.js'],
  ],
]) {
  test(`${name} fails closed with the difference recorded`, async () => {
    const c = compare(streamed(listing(names)));
    await assert.rejects(c.run(), message);
    assert.equal(c.record.state, 'module-mismatch');
    assert.equal(c.record.moduleCompare.state, 'mismatch');
    assert.deepEqual(c.record.moduleCompare[field], expected);
    assert.ok(!JSON.stringify(c.record).includes(secret));
  });
}

test('a different main module fails closed', async () => {
  const c = compare(streamed(listing(all, { mainModule: 'chunks/a.mjs' })));
  await assert.rejects(c.run(), /main module differs/);
  assert.equal(c.record.state, 'module-mismatch');
});

for (const [name, fetcher, message] of [
  ['a truncated stream', streamed(listing(all), { cutAt: 300 }), /truncated/],
  [
    'a body over the byte limit',
    streamed(listing(all, { extra: { padding: 'x'.repeat(2_000_000) } })),
    /exceeds its byte limit/,
  ],
  [
    'a declared length over the byte limit',
    streamed(listing(all), { length: 50_000_000 }),
    /exceeds its byte limit/,
  ],
  [
    'an API error',
    streamed(
      JSON.stringify({
        success: false,
        errors: [{ code: 10007, message: 'version not found' }],
        result: null,
      })
    ),
    /API error: version not found/,
  ],
  [
    'a persistent HTTP 500',
    streamed('{"success":false}', { status: 500 }),
    /listing failed \(500\) after 5 attempts/,
  ],
  [
    'a persistent HTTP 404',
    streamed('{"success":false}', { status: 404 }),
    /listing failed \(404\) after 5 attempts/,
  ],
  [
    'an HTTP 403',
    streamed('{"success":false}', { status: 403 }),
    /listing failed \(403\) after 1 attempt\b/,
  ],
  ['malformed JSON', streamed('{"success":tru}'), /Malformed/],
]) {
  test(`${name} fails closed before staging`, async () => {
    const c = compare(fetcher);
    await assert.rejects(c.run(), message);
    assert.equal(c.record.state, 'module-compare-failed');
    assert.equal(c.record.moduleCompare.state, 'failed');
  });
}

test('the scanner keeps names across chunk splits and ignores other names', () => {
  const body = JSON.stringify({
    result: {
      modules: [
        { name: 'résumé/\\"quoted\\".js', content_base64: secret },
        { name: 'a\\u0041.js' },
      ],
      main_module: 'index.js',
      bindings: [{ name: 'IGNORED' }],
    },
    success: true,
  });
  for (const size of [1, 2, 3, 5, 13]) {
    const scanner = createModuleNameScanner();
    for (let i = 0; i < body.length; i += size)
      scanner.feed(body.slice(i, i + size));
    const out = scanner.finish();
    assert.deepEqual(out.names, ['résumé/\\"quoted\\".js', 'a\\u0041.js']);
    assert.equal(out.mainModule, 'index.js');
    assert.equal(out.success, true);
  }
});

test('the read limit follows the measured upload', () => {
  assert.equal(
    moduleReadLimit({ script: { bytes: 3000, moduleCount: 2 } }),
    4000 + 4096 + 1024 * 1024
  );
  assert.throws(() => moduleReadLimit({}), /measurements are required/);
});

test('the read sends the deploy credential with a bounded timeout', async () => {
  let seen;
  await readUploadedModuleNames({
    url: 'https://api.example/v?include=modules',
    token: 'deploy',
    maxBytes: 1_000_000,
    fetcher: async (url, options) => {
      seen = options;
      return streamed(listing(all))();
    },
  });
  assert.equal(seen.headers.Authorization, 'Bearer deploy');
  assert.equal(seen.redirect, 'error');
  assert.ok(seen.signal);
});

// JSON text written by hand, so the scanner decodes real escapes: é and
// a 😀 surrogate pair, next to raw multibyte UTF-8.
const unicodeBody = [
  '{"success":true,"result":{"main_module":"index.js","modules":[',
  '{"name":"index.js","content_base64":"aW5kZXg="},',
  '{"name":"caf\\u00e9/\\ud83d\\ude00.js","content_base64":"eA=="},',
  '{"name":"café/😀-raw.js","content_base64":"eQ=="}',
  ']}}',
].join('');

test('the streamed reader decodes escapes, surrogate pairs and split UTF-8', async () => {
  for (const chunk of [1, 2, 3]) {
    const listing = await readUploadedModuleNames({
      url: 'https://api.example/v?include=modules',
      token: 'deploy',
      maxBytes: 1_000_000,
      fetcher: streamed(unicodeBody, { chunk }),
    });
    assert.deepEqual(listing.names, [
      'index.js',
      'café/😀.js',
      'café/😀-raw.js',
    ]);
  }
});

test('a non-ASCII module name compares through the full path', async () => {
  const c = compareUploadedModules;
  const record = {
    state: 'uploaded-version',
    versionId: '22222222-2222-2222-2222-222222222222',
    measurements,
  };
  await c({
    record,
    save: () => {},
    manifest: {
      mainModule: 'index.js',
      modules: {
        'index.js': {},
        'café/😀.js': {},
        'café/😀-raw.js': {},
      },
    },
    accountId: 'a'.repeat(32),
    worker: 'w',
    token: 'deploy',
    fetcher: streamed(unicodeBody, { chunk: 1 }),
  });
  assert.equal(record.moduleCompare.state, 'match');
});

test('escaped characters count toward the kept-field cap', () => {
  const scanner = createModuleNameScanner();
  assert.throws(
    () =>
      scanner.feed(
        `{"result":{"modules":[{"name":"${'\\u0041'.repeat(5000)}"}]}}`
      ),
    /field too long/
  );
  const plain = createModuleNameScanner();
  assert.throws(
    () => plain.feed(`{"result":{"main_module":"${'\\n'.repeat(5000)}"}}`),
    /field too long/
  );
});

test('a listing that nests too deeply fails', () => {
  const scanner = createModuleNameScanner();
  assert.throws(() => scanner.feed('['.repeat(40)), /nests too deeply/);
});

test('a listing without a modules array fails the read, not the compare', async () => {
  const c = compare(
    streamed(
      JSON.stringify({ success: true, result: { main_module: 'index.js' } })
    )
  );
  await assert.rejects(c.run(), /has no modules/);
  assert.equal(c.record.state, 'module-compare-failed');
});

test('a missing emitted worker config fails outside the test fixture', () => {
  const root = mkdtempSync(join(tmpdir(), 'wave1-emit-'));
  assert.throws(() => emittedManifest(root, {}), /worker config is missing/);
  assert.deepEqual(
    emittedManifest(root, { WAVE1_PUBLICATION_TEST: '1' }).modules,
    { 'index.js': { type: 'esm' } }
  );
});

// Replies with each status in turn, then the listing.
function sequence(statuses, body = listing(all)) {
  const calls = [];
  return {
    calls,
    fetcher: async (url) => {
      calls.push(url);
      const status = statuses[calls.length - 1];
      return status === undefined
        ? streamed(body)()
        : streamed('{"success":false}', { status })();
    },
  };
}

test('a 404 right after upload is retried with bounded backoff', async () => {
  const s = sequence([404, 404, 503]);
  const waits = [];
  const c = compare(s.fetcher, { sleep: async (ms) => waits.push(ms) });
  await c.run();
  assert.equal(c.record.moduleCompare.state, 'match');
  assert.equal(s.calls.length, 4);
  assert.deepEqual(waits, [2_000, 4_000, 8_000]);
  // Every retry reads the same version; nothing is uploaded again.
  assert.equal(new Set(s.calls).size, 1);
});

test('the retry budget is five reads over about 30 s, then fails closed', async () => {
  const s = sequence([404, 404, 404, 404, 404]);
  const waits = [];
  const c = compare(s.fetcher, { sleep: async (ms) => waits.push(ms) });
  await assert.rejects(
    c.run(),
    /Uploaded module compare failed \(Uploaded module listing failed \(404\) after 5 attempts\); no traffic moved/
  );
  assert.equal(s.calls.length, 5);
  assert.deepEqual(waits, [2_000, 4_000, 8_000, 16_000]);
  assert.equal(
    waits.reduce((sum, ms) => sum + ms, 0),
    30_000
  );
  assert.equal(c.record.state, 'module-compare-failed');
  assert.equal(c.record.moduleCompare.state, 'failed');
  assert.equal(c.record.uploadFailure.rollbackState, 'none');
});

test('a client error other than 404 is not retried', async () => {
  for (const status of [400, 401, 403, 429]) {
    const s = sequence([status]);
    const c = compare(s.fetcher, {
      sleep: async () => assert.fail('must not wait'),
    });
    await assert.rejects(c.run(), new RegExp(`failed \\(${status}\\)`));
    assert.equal(s.calls.length, 1);
  }
});

test('a malformed body after a retried 404 still fails closed', async () => {
  const s = sequence([404], '{"success":tru}');
  const c = compare(s.fetcher);
  await assert.rejects(c.run(), /Malformed/);
  assert.equal(s.calls.length, 2);
  assert.equal(c.record.state, 'module-compare-failed');
});

const validIds = {
  accountId: 'e8912e2867beecc673d171907bf09649',
  worker: 'tuturuuu-finance',
  versionId: '22222222-2222-2222-2222-222222222222',
};

test('valid deploy identifiers build the module listing URL unchanged', () => {
  assert.equal(
    uploadedModulesUrl(validIds),
    'https://api.cloudflare.com/client/v4/accounts/e8912e2867beecc673d171907bf09649/workers/workers/tuturuuu-finance/versions/22222222-2222-2222-2222-222222222222?include=modules'
  );
  assert.match(
    uploadedModulesUrl({ ...validIds, worker: 'a_b-1' }),
    /\/workers\/workers\/a_b-1\/versions\//u
  );
});

for (const [field, value, message] of [
  ['versionId', '../../scripts/tuturuuu-finance', /must be a UUID/],
  ['versionId', `${validIds.versionId}?include=content`, /must be a UUID/],
  ['versionId', `${validIds.versionId}#`, /must be a UUID/],
  ['versionId', `${validIds.versionId}/settings`, /must be a UUID/],
  ['versionId', `${validIds.versionId}\n`, /must be a UUID/],
  ['versionId', undefined, /must be a UUID/],
  ['accountId', validIds.accountId.toUpperCase(), /32 lowercase hex/],
  ['accountId', 'z'.repeat(32), /32 lowercase hex/],
  ['accountId', `${'a'.repeat(30)}..`, /32 lowercase hex/],
  ['accountId', `${'a'.repeat(31)}/`, /32 lowercase hex/],
  ['worker', '../tuturuuu-finance', /Cloudflare script name/],
  ['worker', 'tuturuuu-finance?x=1', /Cloudflare script name/],
  ['worker', 'tuturuuu-finance#', /Cloudflare script name/],
  ['worker', 'tuturuuu/finance', /Cloudflare script name/],
  ['worker', 'Tuturuuu-Finance', /Cloudflare script name/],
  ['worker', 'a'.repeat(64), /Cloudflare script name/],
  ['worker', '', /Cloudflare script name/],
]) {
  test(`an invalid ${field} ${JSON.stringify(value)} is refused`, () => {
    assert.throws(
      () => uploadedModulesUrl({ ...validIds, [field]: value }),
      message
    );
  });
}

test('a record with an invalid version id fails the compare before any read', async () => {
  let reads = 0;
  const c = compare(async () => {
    reads += 1;
    return streamed(listing(all))();
  });
  c.record.versionId = '../../scripts/tuturuuu-finance';
  await assert.rejects(c.run(), /must be a UUID.*no traffic moved/);
  assert.equal(reads, 0);
  assert.equal(c.record.state, 'module-compare-failed');
  assert.match(c.record.moduleCompare.error, /must be a UUID/);
});
