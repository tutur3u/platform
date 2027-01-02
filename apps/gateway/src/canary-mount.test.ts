import { afterEach, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import { withWebRest } from './web-rest.test-helper';
import { createHandler } from './worker';

afterEach(() => vi.unstubAllGlobals());

it.each(['', '/record', '/installs'])(
  'mounts exactly the Canary API %s inside Admin',
  async (suffix) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('fallback', { status: 502 }))
    );
    const handle = createHandler({
      manifest,
      cache: () => ({ match: async () => undefined, put: async () => {} }),
      now: () => 0,
    });
    const fetch = vi.fn(
      async (_request: Request) => new Response(null, { status: 204 })
    );
    const env = {
      ...withWebRest(),
      PUBLIC_HOST: 'tuturuuu.com',
      GATEWAY_MOUNTED_PATHS: '/admin,/admin/*',
      MOUNT_ADMIN: { fetch },
    };
    const path = '/api/v1/infrastructure/canary-access' + suffix;
    const origin = 'https://tuturuuu.com';
    const request = new Request(origin + path, {
      method: suffix ? 'GET' : 'POST',
      headers: {
        origin,
        cookie: 'fixture=yes',
        'x-forwarded-host': 'example.test',
      },
      body: suffix ? undefined : '{}',
    });
    expect((await handle(request, env)).status).toBe(204);
    const sent = fetch.mock.calls[0]![0];
    expect(sent.url).toBe(origin + '/admin' + path);
    expect(sent.headers.get('cookie')).toBe('fixture=yes');
    expect(sent.headers.get('origin')).toBe(origin);
    expect(sent.headers.has('x-forwarded-host')).toBe(false);
    if (!suffix) expect(await sent.text()).toBe('{}');
    for (const url of [
      origin + path + '/unknown',
      origin + path + '/',
      origin + path.replace('canary', '%63anary'),
      'https://example.test' + path,
    ]) {
      await handle(new Request(url), env);
    }
    const missing = await handle(new Request(origin + path), {
      ...env,
      MOUNT_ADMIN: undefined,
    });
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('off');
    expect(fetch).toHaveBeenCalledTimes(1);
  }
);
