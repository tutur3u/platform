// Credential-isolation probe for the emitted External Worker, run from
// anonymous.runtime.mjs against its local Worker. The outbound handler stands
// in for Supabase, so the probe sees every session read and service-role query.
import assert from 'node:assert/strict';

const base64Url = (value) => Buffer.from(value).toString('base64url');
const userId = '00000000-0000-4000-8000-000000000001';
const now = Math.floor(Date.now() / 1000);
const accessToken = [
  base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
  base64Url(
    JSON.stringify({ sub: userId, role: 'authenticated', exp: now + 3600 })
  ),
  base64Url('synthetic-signature'),
].join('.');
const user = {
  id: userId,
  aud: 'authenticated',
  role: 'authenticated',
  email: 'probe@example.invalid',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-01-01T00:00:00Z',
};
const session = `base64-${base64Url(
  JSON.stringify({
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: 'synthetic-refresh',
    user,
  })
)}`;
const secrets = [accessToken, 'synthetic-first-party', 'synthetic-verifier'];

/** Apex credentials a signed-in visitor carries to `tuturuuu.com/external`. */
export const credentialHeaders = {
  // Both the runtime binding and the build-time fixture project names.
  cookie: [
    `sb-synthetic-auth-token=${session}`,
    `sb-external-fixture-auth-token=${session}`,
    '__Host-ttr_session=synthetic-first-party',
    'tuturuuu_web_pkce=synthetic-verifier',
  ].join('; '),
  authorization: `Bearer ${accessToken}`,
};

/** Records `outgoing` and answers the Supabase calls the session page makes. */
export function syntheticOutbound(outgoing, outbound) {
  const url = new URL(outgoing.url);
  outbound.push({
    path: url.pathname,
    cookie: outgoing.headers.get('cookie') ?? '',
    authorization: outgoing.headers.get('authorization') ?? '',
  });
  const json = (body) =>
    new Response(JSON.stringify(body), {
      headers: { 'content-type': 'application/json' },
    });
  if (url.pathname === '/auth/v1/user') return json(user);
  if (url.pathname === '/rest/v1/ai_chats') return json([]);
  return new Response('{"error":"synthetic denial"}', {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * The subdomain control must resolve the session and run the service-role
 * query; the same credentials under the mount must reach neither.
 */
export async function assertMountedCredentialIsolation({
  get,
  outbound,
  mounted,
}) {
  outbound.splice(0);
  await get('external.tuturuuu.com', '/supabase', credentialHeaders);
  const control = outbound.splice(0);
  assert.ok(
    control.some(
      ({ path, authorization }) =>
        path === '/auth/v1/user' && authorization === `Bearer ${accessToken}`
    ),
    'subdomain control did not resolve the session'
  );
  assert.ok(
    control.some(({ path }) => path === '/rest/v1/ai_chats'),
    'subdomain control did not run the query'
  );

  const storage = [
    ['GET', '/api/storage/list?path=demo'],
    ['GET', '/api/storage/analytics'],
    ['GET', '/api/storage/download/demo/x.html'],
    ['POST', '/api/storage/upload'],
    ['POST', '/api/storage/share'],
    ['POST', '/api/storage/share-batch'],
    ['DELETE', '/api/storage/delete'],
  ];
  for (const [method, path] of storage) {
    const response = await get('external.tuturuuu.com', path, {}, method);
    assert.equal(response.status, 403, `anonymous ${method} ${path}`);
  }
  assert.deepEqual(
    outbound.splice(0),
    [],
    'anonymous storage reached upstream'
  );

  if (!mounted) {
    const response = await get(
      'tuturuuu.com',
      '/external/supabase',
      credentialHeaders
    );
    assert.equal(response.status, 404);
    return;
  }
  for (const [method, path] of [
    ['GET', '/external/supabase'],
    ['GET', '/external/supabase/'],
    ['GET', '/external/%73upabase'],
    ['GET', '/external/Supabase'],
    ['GET', '/external/sdk'],
    ['GET', '/external/sdk/smoke'],
    ...storage.map(([verb, rest]) => [verb, `/external${rest}`]),
  ]) {
    const response = await get('tuturuuu.com', path, credentialHeaders, method);
    assert.equal(response.status, 404, `${method} ${path}`);
    assert.equal(response.headers['set-cookie'], undefined, path);
  }
  assert.deepEqual(
    outbound.splice(0),
    [],
    'an unlisted mounted path reached app code'
  );

  for (const path of [
    '/external',
    '/external/ai',
    '/external/types',
    '/external/api/build-info',
  ]) {
    const response = await get('tuturuuu.com', path, credentialHeaders);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers['set-cookie'], undefined, path);
  }
  const leaked = outbound.filter(({ cookie, authorization }) =>
    secrets.some(
      (secret) => cookie.includes(secret) || authorization.includes(secret)
    )
  );
  assert.deepEqual(leaked, [], 'a mounted request forwarded apex credentials');
  assert.ok(
    outbound.every(({ path }) => path !== '/rest/v1/ai_chats'),
    'a mounted request ran the ai_chats query'
  );
}
