import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  demoAccountFromEnv,
  prepareMacListing,
  renderChecklist,
  reviewAttributes,
  selectBuild,
  selectEditable,
} from './mac-listing.mjs';
import { assertAllowedWrite } from './mac-listing-writes.mjs';
import { auditAgeRating } from './mac-readiness.mjs';
import { planScreenshots, uploadAsset } from './mac-screenshots.mjs';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const listing = JSON.parse(
  readFileSync(path.join(root, 'apps/mobile/store/metadata/macos.json'), 'utf8')
);
const testInformation = {
  contactFirstName: 'Review',
  contactLastName: 'Contact',
  contactPhone: '+10000000000',
  contactEmail: 'contact@example.com',
  demoAccountRequired: true,
  demoAccountName: 'reviewer@tutur3u.com',
  demoAccountPassword: 'fixture-only',
  notes: 'Sign in with email.',
};
const build = (number, version, extra = {}) => ({
  id: `build-${number}`,
  attributes: {
    version: String(number),
    processingState: 'VALID',
    usesNonExemptEncryption: false,
    ...extra,
  },
  relationships: { preReleaseVersion: { data: { id: `train-${version}` } } },
});
const train = (version) => ({
  type: 'preReleaseVersions',
  id: `train-${version}`,
  attributes: { version },
});

function fakeApple({ beta = testInformation } = {}) {
  const calls = [];
  let created = 0;
  const apple = async (url, options = {}) => {
    const method = options.method ?? 'GET';
    calls.push({
      method,
      url,
      body: options.body ? JSON.parse(options.body) : undefined,
    });
    if (method === 'POST') {
      created += 1;
      return {
        data: {
          id: `new${created}`,
          attributes: {
            uploadOperations: [
              {
                method: 'PUT',
                url: 'https://upload.apple.com/part',
                offset: 0,
                length: 4,
              },
            ],
          },
        },
      };
    }
    if (method !== 'GET') return null;
    if (url.startsWith('/v1/builds?'))
      return {
        data: [build(7, '0.27.58'), build(6, '0.27.57')],
        included: [train('0.27.58'), train('0.27.57')],
      };
    if (url.includes('filter%5Bplatform%5D=MAC_OS'))
      return {
        data: [
          {
            id: 'mac1',
            attributes: {
              appStoreState: 'PREPARE_FOR_SUBMISSION',
              versionString: '1.0',
            },
          },
        ],
      };
    if (url.includes('filter%5Bplatform%5D=IOS'))
      return { data: [{ attributes: { copyright: '2026 Tuturuuu' } }] };
    if (url.endsWith('/betaAppReviewDetail'))
      return { data: { attributes: beta } };
    if (url.endsWith('/appInfos'))
      return {
        data: [
          { id: 'info1', attributes: { state: 'PREPARE_FOR_SUBMISSION' } },
        ],
      };
    if (url.endsWith('/primaryCategory')) return { data: { id: 'x' } };
    if (url === '/v1/apps/app1') return { data: { attributes: {} } };
    return { data: [] };
  };
  return { apple, calls };
}

const run = (fake, apply, extra = {}) =>
  prepareMacListing({
    apple: fake.apple,
    appId: 'app1',
    listing,
    apply,
    root,
    log: () => {},
    fetcher: async () => ({ ok: true }),
    ...extra,
  });

test('a dry run sends no write to Apple', async () => {
  const fake = fakeApple();
  const { checklist, writes } = await run(fake, false);
  assert.ok(writes.length > 0);
  assert.deepEqual(
    fake.calls.filter((call) => call.method !== 'GET'),
    []
  );
  assert.ok(checklist.some(([, status]) => status === 'PLANNED'));
  assert.ok(
    !checklist.some(
      ([name, status]) => name === 'Build attached' && status === 'DONE'
    )
  );
});

test('apply renames the version, attaches the build and never submits', async () => {
  const fake = fakeApple();
  const { checklist } = await run(fake, true);
  const writes = fake.calls.filter((call) => call.method !== 'GET');
  const version = writes.find(
    (call) => call.url === '/v1/appStoreVersions/mac1'
  );
  assert.deepEqual(version.body.data.attributes, {
    versionString: '0.27.58',
    copyright: '2026 Tuturuuu',
  });
  const attach = writes.find((call) =>
    call.url.endsWith('/relationships/build')
  );
  assert.deepEqual(attach.body, { data: { type: 'builds', id: 'build-7' } });
  assert.equal(
    writes.filter((call) => call.url === '/v1/appScreenshots').length,
    16
  );
  for (const call of writes) {
    assertAllowedWrite(call.method, call.url);
    assert.doesNotMatch(call.url, /reviewSubmission|Submission|ageRating/i);
  }
  const review = writes.find(
    (call) => call.url === '/v1/appStoreReviewDetails'
  );
  assert.equal(
    review.body.data.attributes.demoAccountName,
    'reviewer@tutur3u.com'
  );
  assert.doesNotMatch(review.body.data.attributes.notes, /fixture-only|@/);
  assert.doesNotMatch(JSON.stringify(checklist), /fixture-only|reviewer@/);
});

test('incomplete reviewer access is left to the owner', async () => {
  const fake = fakeApple({
    beta: { ...testInformation, demoAccountName: 'a@gmail.com' },
  });
  const { checklist } = await run(fake, true);
  assert.ok(
    !fake.calls.some((call) => call.url.includes('appStoreReviewDetails'))
  );
  assert.ok(
    checklist.some(
      ([name, status]) =>
        name === 'App Review information' && status === 'NEEDS-OWNER'
    )
  );
  assert.equal(reviewAttributes(undefined), null);
});

test('demo account secrets validate routed domain and merge with reviewer contact', async () => {
  assert.equal(demoAccountFromEnv({}), null);
  assert.throws(
    () =>
      demoAccountFromEnv({
        APP_REVIEW_DEMO_ACCOUNT_NAME: 'qa@tutur3u.com',
      }),
    /set together/u
  );
  assert.throws(
    () =>
      demoAccountFromEnv({
        APP_REVIEW_DEMO_ACCOUNT_NAME: 'qa@tuturuuu.com',
        APP_REVIEW_DEMO_ACCOUNT_PASSWORD: 'synthetic-password',
      }),
    /@tutur3u\.com/u
  );
  const demoAccount = demoAccountFromEnv({
    APP_REVIEW_DEMO_ACCOUNT_NAME: 'qa-mac@tutur3u.com',
    APP_REVIEW_DEMO_ACCOUNT_PASSWORD: 'synthetic-password',
  });
  const fake = fakeApple({
    beta: {
      contactFirstName: 'Review',
      contactLastName: 'Contact',
      contactPhone: '+10000000000',
      contactEmail: 'contact@example.com',
    },
  });
  const { checklist } = await run(fake, true, { demoAccount });
  const review = fake.calls.find(
    (call) => call.method === 'POST' && call.url === '/v1/appStoreReviewDetails'
  );
  assert.equal(
    review.body.data.attributes.demoAccountName,
    'qa-mac@tutur3u.com'
  );
  assert.equal(
    review.body.data.attributes.demoAccountPassword,
    'synthetic-password'
  );
  assert.doesNotMatch(
    review.body.data.attributes.notes,
    /synthetic-password|qa-mac@/u
  );
  assert.doesNotMatch(JSON.stringify(checklist), /synthetic-password|qa-mac@/u);
});

test('age rating audit catches unanswered mandatory fields while ignoring optional ones', () => {
  assert.deepEqual(auditAgeRating(null), { ready: false, unanswered: [] });
  assert.deepEqual(
    auditAgeRating({
      gambling: false,
      sharedLocation: null,
      messagingAndChat: null,
      kidsAgeBand: null,
      developerAgeRatingInfoUrl: null,
    }),
    { ready: false, unanswered: ['messagingAndChat', 'sharedLocation'] }
  );
  assert.deepEqual(
    auditAgeRating({
      gambling: false,
      sharedLocation: false,
      messagingAndChat: true,
      kidsAgeBand: null,
      ageRatingOverride: null,
      developerAgeRatingInfoUrl: null,
    }),
    { ready: true, unanswered: [] }
  );
});

test('submission and other writes are refused', () => {
  for (const [method, url] of [
    ['POST', '/v1/reviewSubmissions'],
    ['POST', '/v1/reviewSubmissionItems'],
    ['POST', '/v1/appStoreVersionSubmissions'],
    ['PATCH', '/v1/ageRatingDeclarations/1'],
    ['DELETE', '/v1/appStoreVersions/1'],
    ['POST', '/v1/certificates'],
    ['PATCH', '/v1/appStoreVersions/1/relationships/other'],
    ['PATCH', '/v1/appStoreVersions/..'],
    ['PATCH', '/v1/appStoreVersions/.'],
    ['DELETE', '/v1/appScreenshots/..'],
  ])
    assert.throws(() => assertAllowedWrite(method, url), /Refusing/);
});

test('primaryCategory and reviewDetail reads fail closed on non-404 errors without overwriting shared fields', async () => {
  for (const failure of [
    Object.assign(
      new Error(
        'Store API request failed (429, /v1/appInfos/info1/primaryCategory)'
      ),
      {
        status: 429,
      }
    ),
    Object.assign(
      new Error(
        'Store API request failed (503, /v1/appInfos/info1/primaryCategory)'
      ),
      {
        status: 503,
      }
    ),
    new TypeError('fetch failed'),
  ]) {
    const base = fakeApple();
    const calls = [];
    const apple = async (url, options = {}) => {
      calls.push({ method: options.method ?? 'GET', url });
      if (url.endsWith('/primaryCategory')) throw failure;
      return base.apple(url, options);
    };
    await assert.rejects(run({ apple, calls }, true), (err) => err === failure);
    assert.ok(
      !calls.some(
        (call) => call.method === 'PATCH' && call.url === '/v1/appInfos/info1'
      ),
      'must never overwrite primaryCategory after a failed read'
    );
  }

  const base404 = fakeApple();
  const apple404 = async (url, options = {}) => {
    if (url.endsWith('/primaryCategory')) {
      const err = new Error(
        'Store API request failed (404, /v1/appInfos/info1/primaryCategory)'
      );
      err.status = 404;
      throw err;
    }
    return base404.apple(url, options);
  };
  await run({ apple: apple404, calls: base404.calls }, true);
  assert.ok(
    base404.calls.some(
      (call) =>
        call.method === 'PATCH' &&
        call.url === '/v1/appInfos/info1' &&
        call.body?.data?.relationships?.primaryCategory?.data?.id ===
          'PRODUCTIVITY'
    )
  );

  const reviewErr = Object.assign(
    new Error(
      'Store API request failed (500, /v1/appStoreVersions/mac1/appStoreReviewDetail)'
    ),
    { status: 500 }
  );
  const baseReview = fakeApple();
  const reviewCalls = [];
  const appleReview = async (url, options = {}) => {
    reviewCalls.push({ method: options.method ?? 'GET', url });
    if (url.endsWith('/appStoreReviewDetail')) throw reviewErr;
    return baseReview.apple(url, options);
  };
  await assert.rejects(
    run({ apple: appleReview, calls: reviewCalls }, true),
    (err) => err === reviewErr
  );
  assert.ok(
    !reviewCalls.some((call) => call.url.includes('/appStoreReviewDetails'))
  );
});

test('renderChecklist escapes markdown pipes and newlines', () => {
  const md = renderChecklist([['Screenshots en-US', 'NEEDS-OWNER', 'a|b\nc']]);
  assert.match(md, /\| Screenshots en-US \| NEEDS-OWNER \| a\\\|b c \|/u);
});

test('the build and editable version are unambiguous', () => {
  const builds = [
    build(9, '0.27.59', { processingState: 'PROCESSING' }),
    build(8, '0.27.58', { buildAudienceType: 'INTERNAL_ONLY' }),
    build(7, '0.27.58'),
    build(6, '0.27.57'),
  ];
  const trains = [train('0.27.57'), train('0.27.58'), train('0.27.59')];
  assert.equal(selectBuild(builds, trains, '').number, 7);
  assert.equal(selectBuild(builds, trains, '6').version, '0.27.57');
  assert.throws(() => selectBuild(builds, trains, '9'), /not processed/);
  assert.throws(() => selectBuild([], [], ''), /upload one first/);
  const editable = {
    attributes: { appVersionState: 'PREPARE_FOR_SUBMISSION' },
  };
  const live = { attributes: { appVersionState: 'READY_FOR_DISTRIBUTION' } };
  assert.equal(selectEditable([live, editable]), editable);
  assert.throws(() => selectEditable([live]), /found 0/);
});

test('screenshots are kept, retried or reported, never replaced blindly', () => {
  const files = [
    { name: 'a.jpg', checksum: '1' },
    { name: 'b.jpg', checksum: '2' },
    { name: 'c.jpg', checksum: '3' },
  ];
  const shot = (id, fileName, sourceFileChecksum, state) => ({
    id,
    attributes: { fileName, sourceFileChecksum, assetDeliveryState: { state } },
  });
  const plan = planScreenshots(
    [
      shot('1', 'a.jpg', '1', 'COMPLETE'),
      shot('2', 'b.jpg', null, 'AWAITING_UPLOAD'),
      shot('3', 'owner.png', '9', 'COMPLETE'),
    ],
    files
  );
  assert.deepEqual(plan.keep, ['a.jpg']);
  assert.deepEqual(plan.remove, ['2']);
  assert.deepEqual(plan.foreign, ['owner.png']);
  assert.deepEqual(
    plan.upload.map((file) => file.name),
    ['b.jpg', 'c.jpg']
  );
});

test('screenshot bytes only go to Apple hosts without the API token', async () => {
  const sent = [];
  const operation = { method: 'PUT', offset: 0, length: 2 };
  await uploadAsset(
    [{ ...operation, url: 'https://store.apple.com/a' }],
    Buffer.from('ab'),
    async (url, options) => {
      sent.push(options.headers);
      return { ok: true };
    }
  );
  assert.deepEqual(sent, [{}]);
  await assert.rejects(
    uploadAsset(
      [{ ...operation, url: 'https://apple.com.example.net/a' }],
      Buffer.from('ab')
    ),
    /Unexpected screenshot upload host/
  );
});
