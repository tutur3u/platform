import assert from 'node:assert/strict';
import test from 'node:test';
import { appReadiness, auditAgeRating } from './mac-readiness.mjs';

const APP = 'app1';
const INFO = 'info1';

const notFound = (path) =>
  Object.assign(new Error(`Store API request failed (404, ${path})`), {
    status: 404,
  });
const failure = (status, path) =>
  Object.assign(new Error(`Store API request failed (${status}, ${path})`), {
    status,
  });

const answeredRating = { data: { attributes: { violence: 'NONE' } } };

// Every endpoint answers unless the test overrides it.
function fakeApple(overrides = {}) {
  const calls = [];
  const routes = {
    [`/v1/apps/${APP}`]: () => ({
      data: { attributes: { contentRightsDeclaration: 'DOES_NOT_USE' } },
    }),
    [`/v1/appInfos/${INFO}/ageRatingDeclaration`]: () => answeredRating,
    [`/v1/appInfos/${INFO}/primaryCategory`]: () => ({
      data: { id: 'PRODUCTIVITY' },
    }),
    [`/v1/appPriceSchedules/${APP}/manualPrices?limit=1`]: () => ({
      data: [{ id: 'price1' }],
    }),
    [`/v1/apps/${APP}/appAvailabilityV2`]: () => ({ data: { id: 'avail' } }),
    ...overrides,
  };
  const apple = async (path) => {
    calls.push(path);
    const route = routes[path];
    if (!route) throw new Error(`unexpected read ${path}`);
    return route();
  };
  return { apple, calls };
}

const rowsByLabel = (rows) =>
  Object.fromEntries(rows.map(([label, ready]) => [label, ready]));

test('a fully answered app reports every row ready', async () => {
  const { apple } = fakeApple();
  const rows = await appReadiness(apple, APP, INFO);
  assert.deepEqual(rowsByLabel(rows), {
    'Primary category': true,
    'Age rating answered': true,
    'Content rights declared': true,
    'Price set': true,
    'Availability set': true,
  });
});

test('404 reads mark rows not ready instead of failing', async () => {
  const missing = (path) => () => {
    throw notFound(path);
  };
  const paths = {
    age: `/v1/appInfos/${INFO}/ageRatingDeclaration`,
    category: `/v1/appInfos/${INFO}/primaryCategory`,
    price: `/v1/appPriceSchedules/${APP}/manualPrices?limit=1`,
    availability: `/v1/apps/${APP}/appAvailabilityV2`,
  };
  const { apple } = fakeApple({
    [paths.age]: missing(paths.age),
    [paths.category]: missing(paths.category),
    [paths.price]: missing(paths.price),
    [paths.availability]: missing(paths.availability),
  });
  const rows = await appReadiness(apple, APP, INFO);
  assert.deepEqual(rowsByLabel(rows), {
    'Primary category': false,
    'Age rating answered': false,
    'Content rights declared': true,
    'Price set': false,
    'Availability set': false,
  });
});

test('without an app info record only app-level rows are read', async () => {
  const { apple, calls } = fakeApple();
  const rows = await appReadiness(apple, APP, undefined);
  assert.equal(rowsByLabel(rows)['Primary category'], false);
  assert.equal(rowsByLabel(rows)['Age rating answered'], false);
  assert.ok(!calls.some((path) => path.includes('/appInfos/')));
});

test('readiness reads fail closed on every non-404 error', async () => {
  const targets = [
    `/v1/appInfos/${INFO}/ageRatingDeclaration`,
    `/v1/appInfos/${INFO}/primaryCategory`,
    `/v1/appPriceSchedules/${APP}/manualPrices?limit=1`,
    `/v1/apps/${APP}/appAvailabilityV2`,
  ];
  for (const target of targets) {
    for (const error of [
      failure(400, target),
      failure(403, target),
      failure(429, target),
      failure(503, target),
      new TypeError('fetch failed'),
    ]) {
      const { apple } = fakeApple({
        [target]: () => {
          throw error;
        },
      });
      await assert.rejects(
        appReadiness(apple, APP, INFO),
        (thrown) => thrown === error,
        `${target} must rethrow ${error.message}`
      );
    }
  }
});

test('a failed app read is never swallowed', async () => {
  const error = failure(500, `/v1/apps/${APP}`);
  const { apple } = fakeApple({
    [`/v1/apps/${APP}`]: () => {
      throw error;
    },
  });
  await assert.rejects(
    appReadiness(apple, APP, INFO),
    (thrown) => thrown === error
  );
});

test('a 404 recognised only by its message still counts as missing', async () => {
  const path = `/v1/apps/${APP}/appAvailabilityV2`;
  const { apple } = fakeApple({
    [path]: () => {
      throw new Error(`Store API request failed (404, ${path})`);
    },
  });
  const rows = await appReadiness(apple, APP, INFO);
  assert.equal(rowsByLabel(rows)['Availability set'], false);
});

test('age rating audit lists unanswered required fields only', () => {
  assert.deepEqual(auditAgeRating(undefined), { ready: false, unanswered: [] });
  assert.deepEqual(auditAgeRating({}), { ready: false, unanswered: [] });
  assert.deepEqual(
    auditAgeRating({
      violence: 'NONE',
      gambling: null,
      ageRatingOverride: null,
      kidsAgeBand: undefined,
    }),
    { ready: false, unanswered: ['gambling'] }
  );
  assert.deepEqual(auditAgeRating({ violence: 'NONE', gambling: false }), {
    ready: true,
    unanswered: [],
  });
});
