import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { YAML } from 'bun';
import { readMobileReview } from './mobile-review.mjs';

const version = '0.27.63';
const expected = { version, state: 'IN_REVIEW', releaseType: 'MANUAL' };
const bundleId = 'com.tuturuuu.app.mobile';

function fixtures() {
  return [
    { data: [{ type: 'apps', id: '123', attributes: { bundleId } }] },
    {
      data: [
        {
          type: 'appStoreVersions',
          id: 'private-id',
          attributes: {
            versionString: version,
            platform: 'IOS',
            appVersionState: 'IN_REVIEW',
            releaseType: 'MANUAL',
          },
        },
      ],
    },
  ];
}

function read(pages, calls = []) {
  return readMobileReview(async (input, options) => {
    calls.push({ url: new URL(input), options });
    return Response.json(pages.shift());
  });
}

test('two pinned GETs return only the status projection', async () => {
  const calls = [];
  assert.deepEqual(await read(fixtures(), calls), expected);
  assert.equal(calls.length, 2);
  for (const { url, options } of calls) {
    assert.equal(url.origin, 'https://api.appstoreconnect.apple.com');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(url.searchParams.get('limit'), '2');
    assert.ok(options.signal);
  }
  const [apps, versions] = calls.map((call) => call.url);
  assert.equal(apps.pathname, '/v1/apps');
  assert.equal(apps.searchParams.get('filter[bundleId]'), bundleId);
  assert.equal(versions.pathname, '/v1/apps/123/appStoreVersions');
  assert.equal(versions.searchParams.get('filter[platform]'), 'IOS');
  assert.equal(versions.searchParams.get('filter[versionString]'), version);
});

test('legacy status and all supported release modes', async () => {
  for (const releaseType of ['MANUAL', 'SCHEDULED', 'AFTER_APPROVAL']) {
    const pages = fixtures();
    const attrs = pages[1].data[0].attributes;
    delete attrs.appVersionState;
    attrs.appStoreState = 'PENDING_DEVELOPER_RELEASE';
    attrs.releaseType = releaseType;
    assert.deepEqual(await read(pages), {
      version,
      state: attrs.appStoreState,
      releaseType,
    });
  }
});

const unavailable = { message: 'Mobile review unavailable' };
for (const index of [0, 1]) {
  test(`reject missing, ambiguous or incomplete page ${index + 1}`, async () => {
    for (const mutate of [
      (page) => (page.data = []),
      (page) => page.data.push(page.data[0]),
      (page) => (page.links = { next: 'private-url' }),
      (page) => (page.meta = { paging: { total: 2 } }),
      (page) => (page.data[0].type = 'wrong'),
      (page) => (page.data[0].attributes = null),
    ]) {
      const pages = fixtures();
      mutate(pages[index]);
      const calls = [];
      await assert.rejects(read(pages, calls), unavailable);
      assert.equal(calls.length, index + 1);
    }
  });
}

test('reject wrong target, malformed state and unknown release type', async () => {
  for (const patch of [
    { platform: 'MAC_OS' },
    { versionString: '0.27.64' },
    { appVersionState: null },
    { appVersionState: 'UNKNOWN' },
    { releaseType: null },
    { releaseType: 'private-id' },
  ]) {
    const pages = fixtures();
    Object.assign(pages[1].data[0].attributes, patch);
    await assert.rejects(read(pages), unavailable);
  }
  for (const patch of [{ id: '../' }, { attributes: { bundleId: 'other' } }]) {
    const pages = fixtures();
    Object.assign(pages[0].data[0], patch);
    await assert.rejects(read(pages), unavailable);
    assert.equal(pages.length, 1);
  }
});

test('no provider diagnostics or retry on transport failures', async () => {
  for (const status of [200, 302, 401, 403, 429, 500, null]) {
    let calls = 0;
    await assert.rejects(
      readMobileReview(async () => {
        calls++;
        if (!status) throw new Error('private-url');
        return new Response('private-id', { status });
      }),
      unavailable
    );
    assert.equal(calls, 1);
  }
});

const template = YAML.parse(
  readFileSync(
    new URL('./mobile-review.yaml.disabled', import.meta.url),
    'utf8'
  )
);
const job = template.jobs.review;
test('inert, scheduled-only template with no checkout or deployment secrets', () => {
  assert.deepEqual(template.on, { schedule: [{ cron: '17 * * * *' }] });
  assert.deepEqual(template.permissions, {});
  assert.equal(job.if, '${{ false }}');
  assert.equal(job.environment, 'mobile-review');
  assert.deepEqual(job.permissions, { 'id-token': 'write' });
  assert.equal(job.steps.length, 1);
  assert.doesNotMatch(
    JSON.stringify(template),
    /secrets\.|deployment|checkout/i
  );
});

async function simulate(result, oidc = { value: 'synthetic' }) {
  const lines = [];
  const calls = [];
  const process = {
    env: {
      ACTIONS_ID_TOKEN_REQUEST_URL:
        'https://test.actions.githubusercontent.com/token',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture',
    },
  };
  const code = job.steps[0].run.split('\n').slice(1, -2).join('\n');
  await runInNewContext(`(async () => { ${code} })()`, {
    process,
    URL,
    AbortSignal,
    console: {
      log: (line) => lines.push(line),
      error: (line) => lines.push(line),
    },
    fetch: async (url, options) => {
      calls.push([String(url), options.method, options.redirect]);
      return Response.json(calls.length === 1 ? oidc : result);
    },
  });
  return { lines, calls, exit: process.exitCode };
}

test('execute the template against fake OIDC and status endpoints', async () => {
  const { lines, calls, exit } = await simulate(expected);
  assert.equal(exit, undefined);
  assert.deepEqual(lines, ['iOS 0.27.63 · IN_REVIEW · releaseType MANUAL']);
  assert.deepEqual(calls, [
    [
      'https://test.actions.githubusercontent.com/token?audience=tuturuuu-mobile-review',
      'GET',
      'error',
    ],
    [
      'https://infrastructure.tuturuuu.com/api/v1/mobile-review',
      'GET',
      'error',
    ],
  ]);
});

test('fail closed without leaking malformed broker data or missing OIDC', async () => {
  for (const result of [
    await simulate(expected, {}),
    await simulate({ ...expected, id: 'private-id' }),
    await simulate({ ...expected, version: '0.27.64' }),
    await simulate({ ...expected, state: 'private-id\n' }),
    await simulate({ ...expected, state: 'UNKNOWN' }),
    await simulate({ ...expected, releaseType: 'UNKNOWN' }),
  ]) {
    assert.equal(result.exit, 1);
    assert.deepEqual(result.lines, ['Mobile review unavailable']);
  }
});
