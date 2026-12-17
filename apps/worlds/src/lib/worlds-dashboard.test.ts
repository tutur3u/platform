import { afterEach, expect, it, vi } from 'vitest';
import { handleWorldsDashboard } from '../dashboard/server.ts';

const origin = 'https://tuturuuu.com';
const wsId = '9dbb090f-e716-4836-82fe-1414174edd83';
const cookie = 'sb-project-auth-token.0=fixture; sb-project-auth-token.1=part';
function request(value = cookie) {
  return new Request(origin + '/worlds/personal?next=https://example.org', {
    headers: {
      cookie: value,
      authorization: 'Bearer fixture',
      'x-staff-verified': 'true',
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('preserves public, section, session, API and unrelated routes', () => {
  for (const path of [
    '',
    '/',
    '/edufest',
    '/explore',
    '/studio/',
    '/mind',
    '/labs',
    '/hive',
    '/api',
    '/login',
    '/logout',
    '/verify-token',
    '/mind/personal',
    '/a%2fb',
    '/assets.js',
  ]) {
    expect(
      handleWorldsDashboard(new Request(origin + '/worlds' + path))
    ).toBeNull();
  }
  expect(
    handleWorldsDashboard(new Request('https://example.org/worlds/personal'))
  ).toBeNull();
});

it('does not contact Web without a central session or after logout', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const value of [
    '',
    '__Secure-worlds_session=fixture',
    cookie + '; __Host-tuturuuu_app_signed_out=1',
  ]) {
    const response = await handleWorldsDashboard(request(value));
    expect(response?.status).toBe(403);
    expect(response?.headers.get('cache-control')).toContain('no-store');
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('sends only session cookies to Web and redirects to the canonical dashboard', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ wsId }));
  vi.stubGlobal('fetch', fetch);
  const response = await handleWorldsDashboard(
    request(cookie + '; theme=dark')
  );
  expect(fetch).toHaveBeenCalledWith(
    origin + '/api/v1/workspaces/personal/worlds/dashboard',
    expect.objectContaining({
      headers: { cookie },
      redirect: 'manual',
      cache: 'no-store',
    })
  );
  expect(response?.status).toBe(307);
  expect(response?.headers.get('location')).toBe('/' + wsId + '/worlds');
  expect(response?.headers.get('cache-control')).toContain('no-store');
});

it('tells Web which sessions ended in this browser', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ wsId }));
  vi.stubGlobal('fetch', fetch);
  const ended = 'tuturuuu_ended_sessions=list';
  await handleWorldsDashboard(request(ended + '; theme=dark; ' + cookie));
  expect(fetch).toHaveBeenCalledWith(
    origin + '/api/v1/workspaces/personal/worlds/dashboard',
    expect.objectContaining({ headers: { cookie: cookie + '; ' + ended } })
  );
  // The list alone is no session.
  expect((await handleWorldsDashboard(request(ended)))?.status).toBe(403);
  expect(fetch).toHaveBeenCalledOnce();
});

it('fails closed on denial, upstream redirects, invalid results and outages', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.redirect(origin))
    .mockResolvedValueOnce(Response.json({ wsId: '/example.org' }))
    .mockResolvedValueOnce(new Response('invalid'))
    .mockRejectedValueOnce(new Error());
  vi.stubGlobal('fetch', fetch);
  for (let i = 0; i < 5; i++) {
    const response = await handleWorldsDashboard(request());
    expect(response?.status).toBe(403);
    expect(response?.headers.has('location')).toBe(false);
    expect(response?.headers.get('cache-control')).toContain('no-store');
  }
});
