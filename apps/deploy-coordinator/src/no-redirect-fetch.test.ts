import { describe, expect, it } from 'vitest';
import { fetchWithoutRedirect, isRedirectResponse } from './no-redirect-fetch';
import { opaqueRedirect, workerdFetch } from './workerd-fetch-test-support';

describe('fetchWithoutRedirect', () => {
  it('sends redirect manual, which the Workers runtime accepts', async () => {
    const fetcher = workerdFetch(async () => Response.json({ ok: true }));
    const response = await fetchWithoutRedirect(fetcher, 'https://x.test/a', {
      headers: { accept: 'application/json' },
    });
    expect(response?.status).toBe(200);
    expect(fetcher.redirectModes).toEqual(['manual']);
  });

  it('refuses every redirect answer', async () => {
    for (const answer of [
      () => new Response(null, { status: 301, headers: { location: '/b' } }),
      () => new Response(null, { status: 302, headers: { location: '/b' } }),
      () => new Response(null, { status: 307, headers: { location: '/b' } }),
      () => new Response(null, { status: 308, headers: { location: '/b' } }),
      opaqueRedirect,
    ]) {
      const fetcher = workerdFetch(async () => answer());
      expect(
        await fetchWithoutRedirect(fetcher, 'https://x.test/a')
      ).toBeNull();
    }
  });

  it('recognises each redirect signal on its own', () => {
    const shaped = (props: Record<string, unknown>) => {
      const response = Response.json({ ok: true });
      for (const [key, value] of Object.entries(props))
        Object.defineProperty(response, key, { value });
      return response;
    };
    // An opaque redirect type without the zero status, and a zero status
    // without the opaque type, are each refused.
    expect(isRedirectResponse(shaped({ type: 'opaqueredirect' }))).toBe(true);
    expect(isRedirectResponse(shaped({ status: 0, ok: false }))).toBe(true);
  });

  it('treats a followed redirect as a redirect', () => {
    const followed = Response.json({ ok: true });
    Object.defineProperty(followed, 'redirected', { value: true });
    expect(isRedirectResponse(followed)).toBe(true);
    expect(isRedirectResponse(Response.json({}))).toBe(false);
    expect(isRedirectResponse(new Response('', { status: 404 }))).toBe(false);
  });
});
