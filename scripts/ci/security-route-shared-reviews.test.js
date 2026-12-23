const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PUBLIC_ROUTE_ALLOWLIST } = require('./security-route-permissions');
const {
  digest,
  REVIEWED_SIGNED_IN_ROUTES,
} = require('./security-route-reviewed-signed-in');
const {
  createSharedReviews,
  parseSharedReviews,
  SHARED_REVIEWS,
} = require('./security-route-shared-reviews');

const now = Date.parse('2026-12-10T17:30:00Z');
const auth = 'packages/auth/src/session.ts';
const helper = 'packages/utils/src/helper.ts';
const routes = ['a', 'b', 'c'].map((name) => `apps/web/${name}/route.ts`);
const line = (file, contents) => `${digest(contents)}  ${file}`;

function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-reviews-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), contents);
  }
  return root;
}

const reviewed = (files, review_by = '2027-01-09') =>
  parseSharedReviews([{ reviewer: 'reviewer', review_by, files }]);

test('one changed shared file is one finding, however many routes rely on it', (t) => {
  const root = fixture(t, { [auth]: 'edited', [helper]: 'helper' });
  const shared = createSharedReviews(
    root,
    now,
    reviewed([line(auth, 'auth'), line(helper, 'helper')])
  );
  for (const route of routes)
    assert.equal(shared.check(route, [auth, helper], { dated: true }), false);
  assert.equal(shared.check('other', [helper], { dated: true }), true);
  assert.deepEqual(shared.findings(), [
    {
      kind: 'shared-file',
      file: auth,
      problem: 'changed since its review',
      routes,
    },
  ]);
});

test('a missing, unlisted or expired shared file is a finding', (t) => {
  const root = fixture(t, { [helper]: 'helper' });
  const problem = (reviews, file) => {
    const shared = createSharedReviews(root, now, reviews);
    assert.equal(shared.check(routes[0], [file], { dated: true }), false);
    return shared.findings()[0].problem;
  };
  assert.equal(problem(reviewed([line(auth, 'auth')]), auth), 'missing');
  assert.equal(problem(reviewed([]), helper), 'not in the shared review list');
  for (const date of ['2026-12-09', '2027-01-10', undefined]) {
    const files = [line(helper, 'helper')];
    const reviews = parseSharedReviews([
      { reviewer: 'reviewer', review_by: date, files },
    ]);
    assert.equal(problem(reviews, helper), 'without a current review');
  }
});

test('a signed-in route cannot use a file that has no reviewer or review date', (t) => {
  const root = fixture(t, { [helper]: 'helper' });
  const shared = createSharedReviews(
    root,
    now,
    parseSharedReviews([{ files: [line(helper, 'helper')] }])
  );
  assert.equal(shared.check('public', [helper], { dated: false }), true);
  assert.equal(shared.check(routes[0], [helper], { dated: true }), false);
  assert.deepEqual(shared.findings()[0].routes, [routes[0]]);
});

test('the list rejects a second review of a file, unsafe paths and bad digests', () => {
  assert.throws(
    () => reviewed([line(auth, 'auth'), line(auth, 'edited')]),
    /listed twice/
  );
  for (const invalid of [
    line('../outside.ts', 'x'),
    line('/etc/hosts', 'x'),
    line('packages//auth.ts', 'x'),
    `${'a'.repeat(63)}  ${auth}`,
    auth,
  ])
    assert.throws(() => reviewed([invalid]), /Invalid shared review/);
});

test('every listed file is in use and routes carry no digest for it', () => {
  const used = new Set();
  const lists = [
    ...Object.values(REVIEWED_SIGNED_IN_ROUTES).map((entry) => entry.imports),
    ...Object.values(PUBLIC_ROUTE_ALLOWLIST).map((entry) => entry.also ?? []),
  ];
  for (const list of lists) {
    assert.ok(Array.isArray(list));
    for (const file of list) {
      assert.ok(SHARED_REVIEWS.has(file), `${file} is not listed`);
      used.add(file);
    }
  }
  assert.deepEqual([...used].sort(), [...SHARED_REVIEWS.keys()].sort());
});
