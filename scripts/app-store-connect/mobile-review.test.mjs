import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { readWorkflow } from '../ci/workflow-yaml-test-helper.js';
import { readMobileReview, runReview } from './mobile-review.mjs';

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

const workflow = readWorkflow('mobile-apple-review.yaml', { raw: true });

test('only scheduled and manual main checks use the protected environment', () => {
  assert.deepEqual(workflow.on, {
    schedule: [{ cron: '17 * * * *' }],
    workflow_dispatch: null,
  });
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(workflow.concurrency, {
    group: 'mobile-apple-review',
    'cancel-in-progress': false,
  });
  assert.deepEqual(Object.keys(workflow.jobs), ['review']);
  const { steps, ...job } = workflow.jobs.review;
  assert.deepEqual(job, {
    if: "github.repository == 'tutur3u/platform' && github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')",
    environment: { name: 'easy-testflight-internal', deployment: false },
    'runs-on': 'ubuntu-latest',
    'timeout-minutes': 2,
  });
  assert.equal(workflow.env, undefined);
  assert.equal(steps.length, 2);
  assert.match(steps[0].uses, /^actions\/checkout@[a-f0-9]{40}$/u);
  assert.deepEqual(steps[0], {
    uses: steps[0].uses,
    with: {
      'persist-credentials': false,
      'sparse-checkout': 'scripts/app-store-connect/mobile-review.mjs',
      'sparse-checkout-cone-mode': false,
    },
  });
  assert.deepEqual(steps[1], {
    name: 'Read iOS review status',
    env: {
      EASY_ASC_PRIVATE_KEY: '${{ secrets.EASY_ASC_PRIVATE_KEY }}',
      EASY_ASC_KEY_ID: '${{ vars.EASY_ASC_KEY_ID }}',
      EASY_ASC_ISSUER_ID: '${{ vars.EASY_ASC_ISSUER_ID }}',
    },
    run: 'node scripts/app-store-connect/mobile-review.mjs',
  });
});

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
});
const env = {
  EASY_ASC_KEY_ID: 'TESTKEY123',
  EASY_ASC_ISSUER_ID: '00000000-0000-0000-0000-000000000000',
  EASY_ASC_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }),
};

async function simulate(config, pages) {
  const calls = [];
  const lines = [];
  const exit = await runReview(
    config,
    async (url, options) => {
      calls.push({ url: new URL(url), options });
      return Response.json(pages.shift());
    },
    (line) => lines.push(line)
  );
  return { exit, lines, calls };
}

test('each GET carries a short-lived signature scoped to its exact request', async () => {
  const { exit, lines, calls } = await simulate(env, fixtures());
  assert.equal(exit, 0);
  assert.deepEqual(lines, ['iOS 0.27.63 · IN_REVIEW · releaseType MANUAL']);
  assert.equal(calls.length, 2);
  const scopes = [
    'GET /v1/apps?filter[bundleId]=com.tuturuuu.app.mobile&fields[apps]=bundleId',
    `GET ${calls[1].url.pathname}?filter[platform]=IOS&filter[versionString]=0.27.63&fields[appStoreVersions]=platform,versionString,appVersionState,appStoreState,releaseType`,
  ];
  for (const [index, { url, options }] of calls.entries()) {
    assert.equal(url.origin, 'https://api.appstoreconnect.apple.com');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    const [scheme, token] = options.headers.Authorization.split(' ');
    assert.equal(scheme, 'Bearer');
    const [header, claims, signature] = token.split('.');
    assert.ok(
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url')
      )
    );
    const decode = (part) =>
      JSON.parse(Buffer.from(part, 'base64url').toString());
    assert.deepEqual(decode(header), {
      alg: 'ES256',
      kid: env.EASY_ASC_KEY_ID,
      typ: 'JWT',
    });
    const { iat, exp, ...rest } = decode(claims);
    assert.equal(exp - iat, 130);
    assert.ok(iat <= Date.now() / 1000 && exp > Date.now() / 1000);
    assert.deepEqual(rest, {
      iss: env.EASY_ASC_ISSUER_ID,
      aud: 'appstoreconnect-v1',
      scope: [scopes[index]],
    });
  }
});

test('key load failures stop before any request', async () => {
  for (const name of Object.keys(env)) {
    for (const value of ['', 'invalid', undefined]) {
      assert.deepEqual(await simulate({ ...env, [name]: value }, fixtures()), {
        exit: 1,
        calls: [],
        lines: ['Mobile review unavailable · key load'],
      });
    }
  }
});

test('provider-controlled strings cannot enter the status log', async () => {
  const pages = fixtures();
  pages[1].data[0].attributes.appVersionState = 'IN_REVIEW\n::warning::private';
  const { exit, lines } = await simulate(env, pages);
  assert.equal(exit, 1);
  assert.deepEqual(lines, ['Mobile review unavailable · reading response']);
});

async function expectFailure(request, stage, signer) {
  const lines = [];
  const exit = await runReview(
    env,
    request,
    (line) => lines.push(line),
    signer
  );
  assert.equal(exit, 1);
  assert.deepEqual(lines, [`Mobile review unavailable · ${stage}`]);
}

test('signing errors stop before connecting', async () => {
  let calls = 0;
  await expectFailure(
    () => calls++,
    'signing',
    () => {
      throw new Error('private signing detail');
    }
  );
  assert.equal(calls, 0);
});

test('connection errors on the second GET report the current stage', async () => {
  let calls = 0;
  await expectFailure(() => {
    if (++calls === 1) return Response.json(fixtures()[0]);
    throw new Error('private connection detail');
  }, 'connection');
  assert.equal(calls, 2);
});

test('Apple response reports only status and a recognized code', async () => {
  await expectFailure(
    () =>
      Response.json(
        { errors: [{ code: 'FORBIDDEN_ERROR', detail: 'private' }] },
        { status: 403 }
      ),
    'Apple response HTTP 403 FORBIDDEN_ERROR'
  );
  await expectFailure(
    () => new Response('private', { status: 502 }),
    'Apple response HTTP 502'
  );
});

test('invalid success JSON fails while reading the response', async () => {
  await expectFailure(() => new Response('private'), 'reading response');
});

test('secrets in error text and untrusted codes never reach output', async () => {
  const secret = 'PRIVATE_DIAGNOSTIC_TEXT';
  await expectFailure(() => {
    throw new Error(secret);
  }, 'connection');
  for (const code of [secret, env.EASY_ASC_KEY_ID, 'NOT_AUTHORIZED\nprivate']) {
    await expectFailure(
      () =>
        Response.json(
          { errors: [{ code, title: secret, detail: env.EASY_ASC_ISSUER_ID }] },
          { status: 401 }
        ),
      'Apple response HTTP 401'
    );
  }
});
