import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createInternalApiClient,
  getConfiguredInternalApiBaseUrl,
  withForwardedInternalApiAuth,
} from './client';

const key = Symbol.for('tuturuuu.internalApi.webApiOriginPolicy');
const anchor = globalThis as Record<symbol, unknown>;
const previous = anchor[key];

afterEach(() => {
  if (previous === undefined) delete anchor[key];
  else anchor[key] = previous;
  vi.unstubAllEnvs();
});

describe('a redirect that answers a credentialed call', () => {
  const refuse = Symbol.for('tuturuuu.internalApi.refuseWebApiRedirects');
  const call = async (status: number) => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(status < 300 ? '{"ok":true}' : null, { status })
    );
    const client = createInternalApiClient(
      withForwardedInternalApiAuth(new Headers({ cookie: 'session=fixture' }), {
        baseUrl: 'https://tuturuuu.com',
        fetch,
      })
    );
    const response = await client.fetch('/api/v1/probe');
    return { init: fetch.mock.calls[0]?.[1], response };
  };
  afterEach(() => {
    delete anchor[refuse];
  });

  it.each([301, 302, 303, 307, 308])(
    'is an error in an app that refuses it (%i)',
    async (status) => {
      anchor[refuse] = true;
      const { init, response } = await call(status);
      expect(init?.redirect).toBe('manual');
      expect(response.status).toBe(502);
    }
  );

  it('leaves a normal answer alone', async () => {
    anchor[refuse] = true;
    const { response } = await call(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it('keeps the default handling in every other app', async () => {
    const { init, response } = await call(307);
    expect(init && 'redirect' in init).toBe(false);
    expect(response.status).toBe(307);
  });
});

describe('credentialed Web origin reads', () => {
  it.each(['https://evil.example', '', 'https://tuturuuu.com@evil.example'])(
    'rejects %j before forwarding credentials or falling back',
    async (origin) => {
      vi.stubEnv('INTERNAL_WEB_API_ORIGIN', origin);
      vi.stubEnv('WEB_APP_URL', 'https://tuturuuu.com');
      anchor[key] = () => {
        throw new Error('Untrusted Web origin');
      };
      const fetch = vi.fn();
      const client = createInternalApiClient({
        fetch,
        defaultHeaders: {
          Cookie: 'session=fixture',
          Authorization: 'Bearer fixture',
        },
      });
      await expect(client.json('/api/v1/probe')).rejects.toThrow(
        'Untrusted Web origin'
      );
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it('resolves again on every read, including when the binding becomes unset', () => {
    const policy = vi.fn((env: Record<string, string | undefined>) => {
      if (env.INTERNAL_WEB_API_ORIGIN === 'https://evil.example')
        throw new Error('Untrusted Web origin');
      return env.INTERNAL_WEB_API_ORIGIN ?? 'https://tuturuuu.com';
    });
    anchor[key] = policy;
    vi.stubEnv('INTERNAL_WEB_API_ORIGIN', 'https://web.tutur3u.com');
    expect(getConfiguredInternalApiBaseUrl()).toBe('https://web.tutur3u.com');
    vi.stubEnv('INTERNAL_WEB_API_ORIGIN', 'https://evil.example');
    expect(getConfiguredInternalApiBaseUrl).toThrow('Untrusted Web origin');
    vi.stubEnv('INTERNAL_WEB_API_ORIGIN', undefined);
    vi.stubEnv('WEB_APP_URL', 'https://unintended.example');
    expect(getConfiguredInternalApiBaseUrl()).toBe('https://tuturuuu.com');
    expect(policy).toHaveBeenCalledTimes(3);
  });

  it('forwards credentials only to the policy origin across module instances', async () => {
    anchor[key] = () => 'https://web.tutur3u.com';
    vi.stubEnv('INTERNAL_WEB_API_ORIGIN', 'https://web.tutur3u.com');
    vi.resetModules();
    const { createInternalApiClient: createClient } = await import('./client');
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response('{}')
    );
    const client = createClient({
      fetch,
      defaultHeaders: {
        Cookie: 'session=fixture',
        Authorization: 'Bearer fixture',
      },
    });
    await client.json('/api/v1/probe');
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://web.tutur3u.com/api/v1/probe');
    expect(new Headers(init?.headers).get('Cookie')).toBe('session=fixture');
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      'Bearer fixture'
    );
  });

  it('keeps unregistered app configuration behavior', () => {
    delete anchor[key];
    vi.stubEnv('INTERNAL_WEB_API_ORIGIN', 'http://localhost:7803');
    expect(getConfiguredInternalApiBaseUrl()).toBe('http://localhost:7803');
  });
});
