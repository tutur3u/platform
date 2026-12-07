import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';

const APEX = 'tuturuuu.com';
const LEGACY = 'teach.tuturuuu.com';
const SESSION_COOKIE =
  'sb-nzamlzqfdwaaxdefwraj-auth-token.0=base64-fixture-token';
const BROWSER_NAV = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  'sec-fetch-site': 'none',
  'sec-fetch-user': '?1',
};

export async function assertApexStopgap(call, assetsDir) {
  const signedHeaders = { ...BROWSER_NAV, cookie: SESSION_COOKIE };

  // Signed-in GET & HEAD under tuturuuu.com/teach -> 302 https://teach.tuturuuu.com/...
  for (const method of ['GET', 'HEAD']) {
    const res = await call('/teach/vi/dashboard?x=1&x=2&q=a%2Fb', APEX, {
      method,
      headers: signedHeaders,
    });
    assert.equal(res.status, 302, method);
    assert.equal(
      res.headers.location,
      'https://teach.tuturuuu.com/vi/dashboard?x=1&x=2&q=a%2Fb',
      method
    );
    assert.equal(res.headers['cache-control'], 'no-store', method);
    assert.equal(res.headers['x-robots-tag'], 'noindex', method);
    assert.equal(res.headers.vary, 'Cookie', method);
    assert.equal(
      res.headers['strict-transport-security'],
      'max-age=63072000',
      method
    );
    assert.equal(res.body, '', method);
  }

  // Bare mount and adversarial inputs pin destination origin strictly to teach.tuturuuu.com.
  for (const [input, expected] of [
    ['/teach', 'https://teach.tuturuuu.com/'],
    ['/teach/', 'https://teach.tuturuuu.com/'],
    [
      '/teach//evil.example/p?x=1&x=2',
      'https://teach.tuturuuu.com/evil.example/p?x=1&x=2',
    ],
    ['/teach/%5cevil.example', 'https://teach.tuturuuu.com/%5cevil.example'],
    [
      '/teach/a%2Fb?tag=1&tag=2',
      'https://teach.tuturuuu.com/a%2Fb?tag=1&tag=2',
    ],
    [
      '/teach/%2F%2Fevil.example',
      'https://teach.tuturuuu.com/%2F%2Fevil.example',
    ],
  ]) {
    const res = await call(input, APEX, { headers: signedHeaders });
    assert.equal(res.status, 302, input);
    assert.equal(res.headers.location, expected, input);
    assert.equal(
      new URL(res.headers.location).origin,
      'https://teach.tuturuuu.com',
      input
    );
  }

  // Signed-out public landing page and login remain intact (canonical SEO + smoke probes).
  const publicHome = await call('/teach', APEX, { headers: BROWSER_NAV });
  assert.equal(publicHome.status, 200);
  const signedOutLogin = await call('/teach/login', APEX, {
    headers: BROWSER_NAV,
  });
  assert.equal(signedOutLogin.status, 307);

  // Excluded paths never redirect even when a central session cookie is present.
  const buildInfo = await call('/teach/api/build-info', APEX, {
    headers: signedHeaders,
  });
  assert.equal(buildInfo.status, 200);
  assert.equal(JSON.parse(buildInfo.body).appName, 'teach');

  const asset = (await readdir(assetsDir)).find((name) =>
    /^layout-[\w-]{8}\.css$/u.test(name)
  );
  assert.ok(asset);
  const css = await call(`/teach/assets/${asset}`, APEX, {
    headers: signedHeaders,
  });
  assert.equal(css.status, 200);

  const robots = await call('/teach/robots.txt', APEX, {
    headers: signedHeaders,
  });
  assert.equal(robots.status, 200);

  const verifyToken = await call(
    '/teach/verify-token?nextUrl=%2Fdashboard',
    APEX,
    { headers: signedHeaders }
  );
  assert.notEqual(verifyToken.status, 302);

  const csp = await call('/teach/api/csp-report', APEX, {
    method: 'POST',
    headers: { ...signedHeaders, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(csp.status, 204);

  const healthProbe = await call('/teach?ttr-health=0', APEX, {
    headers: signedHeaders,
  });
  assert.equal(healthProbe.status, 200);

  const postPage = await call('/teach/dashboard', APEX, {
    method: 'POST',
    headers: signedHeaders,
  });
  assert.notEqual(postPage.status, 302);

  // Nested /lms/teach mount is untouched.
  const lmsMount = await call('/lms/teach/dashboard', APEX, {
    headers: signedHeaders,
  });
  assert.notEqual(lmsMount.status, 302);

  // Legacy host answers browser navigations without sending back to tuturuuu.com/teach.
  const legacyHome = await call('/', LEGACY, { headers: BROWSER_NAV });
  assert.equal(legacyHome.status, 200);
  const legacyDash = await call('/dashboard', LEGACY, { headers: BROWSER_NAV });
  assert.equal(legacyDash.status, 307);
  assert.equal(
    new URL(legacyDash.headers.location).origin,
    'https://teach.tuturuuu.com'
  );
}
