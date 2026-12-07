import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LEARN_ORIGIN,
  LMS_ORIGIN,
  TEACH_ORIGIN,
  lmsArea,
  lmsLoginDestination,
  lmsStopgapDestination,
} from './routing.ts';

for (const [path, area] of [
  ['/lms/teach', 'TEACH'],
  ['/lms/teach/w/courses/course/lesson', 'TEACH'],
  ['/lms/learn/api/v1/tulearn/bootstrap', 'LEARN'],
  ['/lms/learn/vi/parent-invite', 'LEARN'],
  ['/lms/teacher', undefined],
  ['/lms', undefined],
  ['/lms/assets/chunk.js', undefined],
] as const) {
  test(`selects the runtime for ${path}`, () =>
    assert.equal(lmsArea(path), area));
}

for (const [next, expected] of [
  ['/lms/learn/w/parent-invite?x=1&x=2', '/lms/learn/w/parent-invite?x=1&x=2'],
  [
    '/lms?x=1&empty=&x=2&space=a+b&space=a%20b&slash=%2f&unicode=caf%C3%A9#section',
    '/lms?x=1&empty=&x=2&space=a+b&space=a%20b&slash=%2f&unicode=caf%C3%A9',
  ],
  ['//evil.example/lms', '/lms'],
  ['/lms/../account', '/lms'],
  ['/lms/login', '/lms'],
  ['/lms-extra', '/lms'],
]) {
  test(`normalizes the Web login continuation for ${next}`, () => {
    const login = lmsLoginDestination(next ?? null);
    const verify = new URL(login.searchParams.get('returnUrl') ?? '');
    assert.equal(login.origin, 'https://tuturuuu.com');
    assert.equal(login.pathname, '/login');
    assert.equal(verify.origin, login.origin);
    assert.equal(verify.pathname, '/verify-token');
    assert.equal(verify.searchParams.get('nextUrl'), expected);
  });
}

const complexQuery =
  '?x=1&empty=&x=2&space=a+b&space=a%20b&slash=%2f&unicode=Ti%E1%BA%BFng+Vi%E1%BB%87t';

for (const method of ['GET', 'HEAD'] as const) {
  for (const [path, expected] of [
    ['/lms', `${LMS_ORIGIN}/products/lms`],
    ['/lms/', `${LMS_ORIGIN}/products/lms`],
    ['/lms/vi', `${LMS_ORIGIN}/vi/products/lms`],
    ['/lms/vi/', `${LMS_ORIGIN}/vi/products/lms`],
    ['/lms/learn', `${LEARN_ORIGIN}/`],
    ['/lms/learn/', `${LEARN_ORIGIN}/`],
    ['/lms/learn/dashboard', `${LEARN_ORIGIN}/dashboard`],
    ['/lms/learn/vi/dashboard', `${LEARN_ORIGIN}/vi/dashboard`],
    ['/lms/teach', `${TEACH_ORIGIN}/`],
    ['/lms/teach/', `${TEACH_ORIGIN}/`],
    ['/lms/teach/dashboard', `${TEACH_ORIGIN}/dashboard`],
    ['/lms/teach/vi/w/courses/c/l', `${TEACH_ORIGIN}/vi/w/courses/c/l`],
  ] as const) {
    test(`redirects ${method} ${path} preserving repeated query parameters`, () => {
      const dest = lmsStopgapDestination(
        new URL(`https://tuturuuu.com${path}${complexQuery}`),
        method
      );
      assert.ok(dest, `${method} ${path} should redirect`);
      assert.equal(dest.href, `${expected}${complexQuery}`);
    });
  }
}

for (const [method, rawUrl] of [
  ['POST', 'https://tuturuuu.com/lms'],
  ['PUT', 'https://tuturuuu.com/lms/learn/dashboard'],
  ['PATCH', 'https://tuturuuu.com/lms/teach/dashboard'],
  ['DELETE', 'https://tuturuuu.com/lms/teach/dashboard'],
  ['OPTIONS', 'https://tuturuuu.com/lms/learn/dashboard'],
  ['GET', 'https://tuturuuu.com/lms/api/build-info'],
  ['HEAD', 'https://tuturuuu.com/lms/api/build-info'],
  ['GET', 'https://tuturuuu.com/lms/api/csp-report'],
  ['POST', 'https://tuturuuu.com/lms/api/csp-report'],
  ['GET', 'https://tuturuuu.com/lms/assets/chunk.js'],
  ['GET', 'https://tuturuuu.com/lms/verify-token?token=secret'],
  ['GET', 'https://tuturuuu.com/lms/login?next=%2Flms'],
  ['GET', 'https://tuturuuu.com/lms/teacher'],
  ['GET', 'https://tuturuuu.com/lms/learner'],
  ['GET', 'https://tuturuuu.com/lms/learn/api'],
  ['GET', 'https://tuturuuu.com/lms/learn/api/v1/tulearn/bootstrap'],
  ['GET', 'https://tuturuuu.com/lms/learn/api/build-info'],
  ['GET', 'https://tuturuuu.com/lms/learn/api/csp-report'],
  ['GET', 'https://tuturuuu.com/lms/learn/%61pi/build-info'],
  ['GET', 'https://tuturuuu.com/lms/learn/assets/layout-12345678.css'],
  ['GET', 'https://tuturuuu.com/lms/learn/verify-token?token=secret'],
  ['HEAD', 'https://tuturuuu.com/lms/learn/verify-token?token=secret'],
  ['GET', 'https://tuturuuu.com/lms/learn/vi/verify-token?token=secret'],
  ['GET', 'https://tuturuuu.com/lms/learn/verify-token/callback'],
  ['GET', 'https://tuturuuu.com/lms/learn/%76erify-token?token=secret'],
  ['GET', 'https://tuturuuu.com/lms/teach/api'],
  ['GET', 'https://tuturuuu.com/lms/teach/api/build-info'],
  ['GET', 'https://tuturuuu.com/lms/teach/api/csp-report'],
  ['POST', 'https://tuturuuu.com/lms/teach/api/v1/workspaces/w/teach/save'],
  ['GET', 'https://tuturuuu.com/lms/teach/assets/app-12345678.js'],
  ['GET', 'https://tuturuuu.com/lms/teach/verify-token?token=secret'],
  ['GET', 'https://tuturuuu.com/lms/teach/vi/verify-token?token=secret'],
  ['GET', 'https://learn.tuturuuu.com/lms/learn/dashboard'],
  ['GET', 'https://lms.tuturuuu.com/lms'],
] as const) {
  test(`leaves ${method} ${rawUrl} unchanged`, () => {
    assert.equal(lmsStopgapDestination(new URL(rawUrl), method), null);
  });
}

for (const [rawPath, expectedOrigin] of [
  ['/lms/learn//evil.example/dashboard', LEARN_ORIGIN],
  ['/lms/teach///evil.example/dashboard', TEACH_ORIGIN],
  ['/lms/learn/\\evil.example/dashboard', LEARN_ORIGIN],
  ['/lms/teach/\\\\evil.example/dashboard', TEACH_ORIGIN],
  ['/lms/learn/%2f%2fevil.example/dashboard', LEARN_ORIGIN],
  ['/lms/teach/%2F%2Fevil.example/dashboard', TEACH_ORIGIN],
  ['/lms/learn/%5cevil.example/dashboard', LEARN_ORIGIN],
  ['/lms/teach/%5C%5Cevil.example/dashboard', TEACH_ORIGIN],
  ['/lms/learn/@evil.example/dashboard', LEARN_ORIGIN],
] as const) {
  test(`keeps fixed destination origin for ${rawPath}`, () => {
    const dest = lmsStopgapDestination(
      new URL(`https://tuturuuu.com${rawPath}?keep=1&keep=2`),
      'GET'
    );
    assert.ok(dest, `${rawPath} should redirect to fixed origin`);
    assert.equal(dest.origin, expectedOrigin);
    assert.equal(dest.hostname, new URL(expectedOrigin).hostname);
    assert.ok(
      dest.pathname.startsWith('/') && !dest.pathname.startsWith('//'),
      `pathname must stay single-slash rooted: ${dest.pathname}`
    );
    assert.equal(dest.search, '?keep=1&keep=2');
  });
}
