import { afterEach, describe, expect, it, vi } from 'vitest';
import { CREDENTIAL_FREE_MOUNTS } from './forwarding-headers';
import { manifest } from './manifest';
import { withWebRest } from './web-rest.test-helper';
import { type CacheLike, createHandler, type Env } from './worker';

const emptyCache: CacheLike = {
  match: async () => undefined,
  put: async () => {},
};
const handler = () =>
  createHandler({ cache: () => emptyCache, now: () => 0, manifest });

function mountEnv() {
  const external = vi.fn(async (_request: Request) => new Response('external'));
  const ai = vi.fn(async (_request: Request) => new Response('ai'));
  const env = {
    PUBLIC_HOST: 'tuturuuu.com',
    ...withWebRest(),
    GATEWAY_MOUNTED_PATHS: '/external,/external/*,/ai,/ai/*',
    MOUNT_EXTERNAL: { fetch: external },
    MOUNT_AI: { fetch: ai },
  } as unknown as Env;
  return { env, external, ai };
}

const credentials = {
  cookie: 'sb-abc-auth-token=secret; __Host-ttr_session=opaque',
  authorization: 'Bearer secret',
};

afterEach(() => vi.unstubAllGlobals());

describe('External mount', () => {
  it('lists exactly the External mount as credential-free', () => {
    expect([...CREDENTIAL_FREE_MOUNTS]).toEqual(['/external']);
  });

  it.each([
    '/external',
    '/external/',
    '/external/p/acme',
    '/external/api/build-info',
  ])('dispatches %s to External without credentials', async (path) => {
    const { env, external } = mountEnv();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('web'))
    );
    const url = `https://tuturuuu.com${path}?ref=a`;
    const response = await handler()(
      new Request(url, {
        method: 'POST',
        headers: { ...credentials, 'x-trace': 'kept' },
        body: 'payload',
      }),
      env
    );

    expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
    const forwarded = external.mock.calls[0]?.[0];
    expect(forwarded?.url).toBe(url);
    expect(forwarded?.method).toBe('POST');
    expect(forwarded?.headers.get('cookie')).toBeNull();
    expect(forwarded?.headers.get('authorization')).toBeNull();
    expect(forwarded?.headers.get('x-trace')).toBe('kept');
    expect(await forwarded?.text()).toBe('payload');
  });

  it('keeps credentials on other mounts', async () => {
    const { env, ai } = mountEnv();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('web'))
    );
    await handler()(
      new Request('https://tuturuuu.com/ai/externalx', {
        headers: credentials,
      }),
      env
    );
    const forwarded = ai.mock.calls[0]?.[0];
    expect(forwarded?.headers.get('cookie')).toBe(credentials.cookie);
    expect(forwarded?.headers.get('authorization')).toBe(
      credentials.authorization
    );
  });
});
