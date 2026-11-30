import { MEET_AUDIO_REQUEST_MAX_BYTES } from '@tuturuuu/ai/meetings/audio-contract';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { proxy } from './proxy';
import { dispatchThroughMeetProxy } from './runtime/proxy-bridge';

const { limit } = vi.hoisted(() => {
  vi.stubEnv('NODE_ENV', 'production');
  return { limit: vi.fn() };
});

vi.mock('@tuturuuu/auth/proxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/auth/proxy')>()),
  refreshAppSessionForRequest: async () => {
    const { NextResponse } = await import('next/server');
    return { ok: true, response: NextResponse.next() };
  },
}));

vi.mock('@tuturuuu/utils/required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: async () => null,
}));

vi.mock('@tuturuuu/utils/abuse-protection/edge', () => ({
  extractIPFromRequest: () => '192.0.2.1',
  readEdgeAbuseProtectionControls: async () => ({
    ipBlockingEnabled: false,
    rateLimitsEnabled: true,
  }),
}));

vi.mock('@tuturuuu/utils/abuse-protection/edge-trust', () => ({
  getCachedTrustEntries: async () => new Map(),
}));

vi.mock('@tuturuuu/utils/api-proxy-rate-limiters', () => ({
  getRateLimiters: async () => ({
    mutate: [{ limiter: { limit }, window: 'minute' }],
  }),
}));

const chunks = '/api/meet-ai/workspace/meeting/chunks';
const batch = '?audioBatch=1';
const twoMiB = 2 * 1024 * 1024;
const bearer = { authorization: 'Bearer test-credential' };

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
  limit.mockReset().mockResolvedValue({ success: true });
});

it.each([
  ['https://tuturuuu.com', '/meet', chunks + batch, 'POST', false, twoMiB, 204],
  ['https://meet.tuturuuu.com', '', chunks, 'POST', true, twoMiB, 204],
  [
    'https://tuturuuu.com',
    '/meet',
    '/api/other' + batch,
    'POST',
    true,
    twoMiB,
    413,
  ],
  ['https://tuturuuu.com', '/meet', chunks, 'POST', false, twoMiB, 413],
  ['https://tuturuuu.com', '/meet', chunks + batch, 'PUT', true, twoMiB, 413],
  [
    'https://tuturuuu.com',
    '/meet',
    chunks + '/extra' + batch,
    'POST',
    true,
    twoMiB,
    413,
  ],
  [
    'https://tuturuuu.com',
    '/meet',
    chunks + batch,
    'POST',
    true,
    MEET_AUDIO_REQUEST_MAX_BYTES + 1,
    413,
  ],
] as const)(
  '%s%s%s %s (batch header %s, %i bytes) returns %i',
  async (origin, basePath, path, method, batchHeader, size, status) => {
    const headers = new Headers({
      ...bearer,
      'content-length': String(size),
      'content-type': 'application/octet-stream',
      origin,
    });
    if (batchHeader) headers.set('x-meet-audio-batch', '1');
    const dispatch = vi.fn(async (forwarded: Request) => {
      expect((await forwarded.arrayBuffer()).byteLength).toBe(size);
      return new Response(null, { status: 204 });
    });
    const response = await dispatchThroughMeetProxy({
      request: new Request(origin + basePath + path, {
        method,
        headers,
        body: new Uint8Array(size),
      }),
      basePath,
      proxy,
      dispatch,
      waitUntil: () => {},
    });
    expect(response.status).toBe(status);
    if (status === 204) {
      expect(dispatch).toHaveBeenCalledOnce();
    } else {
      expect(dispatch).not.toHaveBeenCalled();
      expect(await response.json()).toEqual({
        error: 'Payload Too Large',
        message: 'Request body exceeds limit',
      });
    }
  }
);

it.each([
  { description: 'no credential', cookie: null, status: 413 },
  { description: 'an unrelated cookie', cookie: 'locale=en', status: 413 },
  {
    description: 'an app-session cookie',
    cookie: 'tuturuuu_app_session=ttr_app_fixture',
    status: 204,
  },
  {
    description: 'a web app-session cookie',
    cookie: 'tuturuuu_web_app_session=ttr_app_fixture',
    status: 204,
  },
  {
    description: 'a chunked Supabase cookie',
    cookie: 'sb-fixture-auth-token.0=test-credential',
    status: 204,
  },
])(
  'handles a marked 2 MiB request with $description',
  async ({ cookie, status }) => {
    const headers = new Headers({
      'content-length': String(twoMiB),
      'content-type': 'application/octet-stream',
    });
    if (cookie) headers.set('cookie', cookie);
    const dispatch = vi.fn(async (forwarded: Request) => {
      expect((await forwarded.arrayBuffer()).byteLength).toBe(twoMiB);
      return new Response(null, { status: 204 });
    });
    const response = await dispatchThroughMeetProxy({
      request: new Request(`https://tuturuuu.com/meet${chunks}${batch}`, {
        method: 'POST',
        headers,
        body: new Uint8Array(twoMiB),
      }),
      basePath: '/meet',
      proxy,
      dispatch,
      waitUntil: () => {},
    });
    expect(response.status).toBe(status);
    expect(dispatch).toHaveBeenCalledTimes(status === 204 ? 1 : 0);
  }
);

it.each([null, '1'])(
  'rejects an oversized stream with Content-Length %s',
  async (contentLength) => {
    const headers = new Headers({
      ...bearer,
      'content-type': 'application/octet-stream',
    });
    if (contentLength) headers.set('content-length', contentLength);
    const init: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers,
      duplex: 'half',
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(MEET_AUDIO_REQUEST_MAX_BYTES));
          controller.enqueue(new Uint8Array(1));
          controller.close();
        },
      }),
    };
    const dispatch = vi.fn();
    const response = await dispatchThroughMeetProxy({
      request: new Request(`https://tuturuuu.com/meet${chunks}${batch}`, init),
      basePath: '/meet',
      proxy,
      dispatch,
      waitUntil: () => {},
    });
    expect(response.status).toBe(413);
    expect(dispatch).not.toHaveBeenCalled();
  }
);

it('rejects rate-limited audio batches before cloning the body', async () => {
  limit.mockReset().mockResolvedValue({
    success: false,
    limit: 1,
    remaining: 0,
    reset: Date.now() + 60_000,
  });
  const request = new NextRequest(
    `https://meet.tuturuuu.com${chunks}${batch}`,
    {
      method: 'POST',
      headers: { ...bearer, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(twoMiB),
    }
  );
  const clone = vi.spyOn(request, 'clone');

  const response = await proxy(request);

  expect(response.status).toBe(429);
  expect(response.headers.get('x-proxy-block-reason')).toBe('route-rate-limit');
  expect(limit).toHaveBeenCalledOnce();
  expect(clone).not.toHaveBeenCalled();
});
