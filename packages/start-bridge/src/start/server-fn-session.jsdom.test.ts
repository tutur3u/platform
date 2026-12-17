// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bridgeServerFnFetch } from './base-path';

// Incident 17 Dec 2026: the Finance proxy answered a page-load server function
// with a plain JSON 401 (session ended). Start hands such a body to the
// loader as if it were page data, and the person saw the 500 status page right
// after a successful invoice save. The bridge fetch must mark it.

function stubFetch(response: Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response)
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('bridgeServerFnFetch in the browser', () => {
  it('marks a proxy 401 as an ended sign-in session', async () => {
    stubFetch(
      Response.json(
        { error: 'Unauthorized' },
        {
          status: 401,
          headers: { 'x-tuturuuu-guard-reason': 'app-session-unauthenticated' },
        }
      )
    );
    const response = await bridgeServerFnFetch('/_serverFn/page', {
      method: 'POST',
    });
    expect(response.status).toBe(401);
    expect(response.headers.get('content-type')).toContain('application/json');
    // Still not a Start response, so callers get the body as a plain result.
    expect(response.headers.has('x-tss-serialized')).toBe(false);
    expect(await response.json()).toEqual({
      error: 'Unauthorized',
      __tuturuuuSessionExpired: true,
    });
  });

  it('marks the mounted (apex) refusal seen in production', async () => {
    // tuturuuu.com/finance, QA user, session ended (17 Dec 2026 repro).
    stubFetch(
      Response.json(
        { code: 'UNAUTHENTICATED', error: 'Authentication required' },
        {
          status: 401,
          headers: {
            'x-tuturuuu-guard-reason': 'auth-assurance-unauthenticated',
          },
        }
      )
    );
    const response = await bridgeServerFnFetch('/finance/_serverFn/page', {
      method: 'POST',
    });
    expect(await response.json()).toEqual({
      error: 'Unauthorized',
      __tuturuuuSessionExpired: true,
    });
  });

  it('keeps a 401 that Start itself wrote, raw responses and other answers', async () => {
    for (const response of [
      Response.json(
        { error: 'Unauthorized' },
        { status: 401, headers: { 'x-tss-serialized': 'true' } }
      ),
      new Response('raw', { status: 401, headers: { 'x-tss-raw': 'true' } }),
      // A 401 from any other layer is not an ended session.
      Response.json({ error: 'Unauthorized' }, { status: 401 }),
      Response.json(
        { error: 'Unauthorized' },
        { status: 401, headers: { 'x-tuturuuu-guard-reason': 'other' } }
      ),
      Response.json({ ok: true }),
      Response.json({ error: 'Forbidden' }, { status: 403 }),
      Response.json({ error: 'Unavailable' }, { status: 503 }),
    ]) {
      stubFetch(response);
      await expect(
        bridgeServerFnFetch('/_serverFn/page', { method: 'POST' })
      ).resolves.toBe(response);
    }
  });
});
