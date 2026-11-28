import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { qaErrorResponse } from './http';
import { mintQaSession, type QaSessionDeps } from './session';

const userId = '11111111-2222-4333-8444-555555555555';
const origin = 'https://tuturuuu.example';

function fixture(fetch: typeof globalThis.fetch): QaSessionDeps {
  return {
    store: {
      recordSession: async () => ({
        userId,
        email: 'qa@example.test',
        runId: 'qa-test',
        expiresAt: '2026-12-01T00:00:00Z',
      }),
    },
    admin: createClient('https://qa.supabase.example', 'fixture', {
      global: {
        fetch: async () =>
          Response.json({ id: userId, hashed_token: 'fixture' }),
      },
    }),
    supabaseUrl: 'https://qa.supabase.example',
    publishableKey: 'fixture',
    cookieOptions: () => ({}),
    fetch,
  };
}

it.each([
  ['18', 18],
  ['0', 1],
  [null, 300],
])(
  'preserves a non-JSON Auth 429 with Retry-After %s',
  async (retryAfter, seconds) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fetch = vi.fn(
        async () =>
          new Response('private upstream body', {
            status: 429,
            headers: retryAfter === null ? {} : { 'Retry-After': retryAfter },
          })
      );
      const response = await mintQaSession(
        fixture(fetch),
        userId,
        userId,
        origin
      ).catch((error: unknown) => qaErrorResponse(error, 'session'));
      expect(response).toBeInstanceOf(Response);
      const result = response as Response;
      expect(result.status).toBe(429);
      expect(result.headers.get('Retry-After')).toBe(String(seconds));
      expect(await result.json()).toMatchObject({
        code: 'QA_AUTH_RATE_LIMITED',
        retryAfter: seconds,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('QA auth session mint failed', {
        stage: 'verifyOtp',
        providerStatus: 429,
        providerCode: null,
      });
    } finally {
      warn.mockRestore();
    }
  }
);
