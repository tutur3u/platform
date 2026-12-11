import { describe, expect, it, vi } from 'vitest';
import { resolveAppBase } from '../../../packages/start-bridge/src/core/mounts';
// @ts-expect-error: the dependency-free CLI module ships no declarations.
import { readCommittedConfig } from '../../../scripts/active-app-mounts.mjs';
import { manifest } from './manifest';
import { matchMountWebPath, WEB_OWNED_MOUNT_SUBPATHS } from './mount-web-paths';
import { createHandler, type Env } from './worker';

const host = 'tuturuuu.com';
const origin = 'https://' + host;
const configuredMounts: string[] =
  readCommittedConfig(false).vars.GATEWAY_MOUNTED_PATHS.split(',');
const handle = createHandler({
  manifest,
  now: () => 0,
  cache: () => ({ match: async () => undefined, put: async () => {} }),
});

function mountEnv(mount: string, extra?: Env) {
  const app = vi.fn(async (request: Request) => {
    expect(
      resolveAppBase(new URL(request.url), {
        app: mount.slice(1),
        basePath: mount,
        mountHosts: [host],
        rootHosts: [],
        unknownHost: 'reject',
      })
    ).toEqual({ mode: 'mounted', basePath: mount });
    return new Response(request.url);
  });
  const web = vi.fn(async (request: Request) => new Response(request.url));
  const env = {
    PUBLIC_HOST: host,
    PUBLIC_WIKI_RATE_LIMIT: { limit: async () => ({ success: true }) },
    GATEWAY_MOUNTED_PATHS: [mount, mount + '/*'].join(','),
    ['MOUNT_' + mount.slice(1).replace(/-/gu, '_').toUpperCase()]: {
      fetch: app,
    },
    WEB_FAMILY_WEB_REST: { fetch: web },
    ...extra,
  } satisfies Env;
  return { app, env, web };
}

function checkPath(path: string, mount = '/ai', carveOuts?: readonly string[]) {
  const url = origin + path;
  return matchMountWebPath(url, new URL(url).pathname, mount, carveOuts);
}

const cases = [
  ['/ai//chats', 'invalid'],
  ['/ai///chats/ref', 'invalid'],
  ['/ai/%63hats', 'invalid'],
  ['/ai/%2563hats', 'invalid'],
  ['/ai/chats%2Fref', 'invalid'],
  ['/ai/chats%5Cref', 'invalid'],
  ['/ai/chats%252Fref', 'invalid'],
  ['/ai/chats%255Cref', 'invalid'],
  ['/ai/chats%3Bref', 'invalid'],
  ['/ai/chats;ref', 'invalid'],
  ['/ai/chats;ref/next', 'invalid'],
  ['/ai/chats./ref', 'invalid'],
  ['/ai/chats%20/ref', 'invalid'],
  ['/ai/%00', 'invalid'],
  ['/ai/chats/%0a', 'invalid'],
  ['/ai/chats/%7f', 'invalid'],
  ['/ai/chats/%C2%85', 'invalid'],
  ['/ai/chats/%', 'invalid'],
  ['/ai/chats/%C0%AF', 'invalid'],
  ['/ai/chats/%u0063', 'invalid'],
  ['/ai/chats/%25u0063', 'invalid'],
  ['/ai/./chats', 'invalid'],
  ['/ai/tmp/../chats', 'invalid'],
  ['/ai/tmp/%2e%2e/chats', 'invalid'],
  ['/ai/tmp/%252e%252e/chats', 'invalid'],
  ['/ai/chats\\ref', 'invalid'],
  ['/ai/Chats', 'invalid'],
  ['/ai/CHATS/ref', 'invalid'],
  ['/ai/K', 'invalid'],
  ['/ai/%E2%84%AA', 'invalid'],
  ['/ai/İ', 'invalid'],
  ['/ai/ı', 'invalid'],
  ['/ai/chats／ref', 'invalid'],
  ['/ai/chats%EF%BC%8Fref', 'invalid'],
  ['/ai', 'mount'],
  ['/ai/Personal/%25', 'mount'],
  ['/ai/Personal/caf%C3%A9', 'mount'],
  ['/ai/chatsx', 'mount'],
  ['/ai/chats', 'web'],
  ['/ai/chats/', 'web'],
  ['/ai/chats/100%25', 'web'],
  ['/ai/chats/caf%C3%A9?x=1&next=%2F', 'web'],
] as const;

describe('shared mount path matching', () => {
  it.each(cases)('classifies %s as %s', (path, owner) => {
    expect(checkPath(path)).toBe(owner);
  });

  it.each([
    ['/wiki/s', 'web'],
    ['/wiki/p/ref', 'web'],
    ['/wiki//s', 'invalid'],
    ['/wiki/%73', 'invalid'],
    ['/wiki/S', 'invalid'],
    ['/wiki//p/ref', 'invalid'],
    ['/wiki/%70/ref', 'invalid'],
    ['/wiki/linK', 'invalid'],
    ['/wiki/İtem', 'invalid'],
    ['/wiki/ıtem', 'invalid'],
    ['/wiki/links', 'mount'],
  ])('classifies synthetic carve-out case %s as %s', (path, owner) => {
    expect(
      checkPath(path, '/wiki', [
        '/wiki/s',
        '/wiki/p',
        '/wiki/link',
        '/wiki/item',
      ])
    ).toBe(owner);
  });
});

describe.each(WEB_OWNED_MOUNT_SUBPATHS)('configured carve-out %s', (path) => {
  const mount = '/' + path.split('/')[1];
  const localPath = path.slice(mount.length + 1);
  const hex = localPath.charCodeAt(0).toString(16);

  it.each([path, path + '/', path + '/ref?next=%2F&tag=a&tag=b'])(
    'forwards the original %s only to Web',
    async (variant) => {
      const { app, env, web } = mountEnv(mount);
      const request = new Request(origin + variant, {
        headers: { 'CF-Connecting-IP': '192.0.2.10' },
      });
      const response = await handle(request, env);
      expect(await response.text()).toBe(request.url);
      expect(app).not.toHaveBeenCalled();
      expect(web).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    mount + '//' + localPath,
    mount + '///' + localPath + '/ref',
    mount + '/%' + hex + localPath.slice(1),
    mount + '/' + localPath.toUpperCase(),
    path + ';ref',
    path + './ref',
    path + '%20/ref',
    path + '%2Fref',
  ])('rejects %s without calling either upstream', async (variant) => {
    const { app, env, web } = mountEnv(mount);
    const response = await handle(
      new Request(origin + variant, {
        headers: { 'CF-Connecting-IP': '192.0.2.10' },
      }),
      env
    );
    expect(response.status).toBe(400);
    expect(app).not.toHaveBeenCalled();
    expect(web).not.toHaveBeenCalled();
  });
});

describe('mount dispatch parity', () => {
  it.each(configuredMounts)(
    'resolves configured mount path %s upstream',
    async (pattern) => {
      const mount = pattern.replace(/\/\*$/u, '');
      const { app, env } = mountEnv(mount, { GATEWAY_MOUNTED_PATHS: pattern });
      const path = pattern.replace(/\*$/u, 'fixture');
      const request = new Request(origin + path + '?next=%2F');
      const response = await handle(request, env);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(request.url);
      expect(app).toHaveBeenCalledExactlyOnceWith(request);
    }
  );

  it.each([
    ['/ai', 'mount'],
    ['/ai/', 'mount'],
    ['/ai/Personal/100%25?next=%2F', 'mount'],
    ['/ai/assets/Logo.svg', 'mount'],
    ['/%61i', 'web'],
    ['//ai', 'web'],
    ['/AI', 'web'],
    ['/en/ai/chats', 'web'],
    ['/vi/ai/chats/?tag=one&tag=two', 'web'],
    ['/api/v1/users/me/%2fpassword', 'web'],
    ['/products/100%25', 'web'],
    ['/products/%2Fai', 'web'],
  ])('routes %s to %s without changing the URL', async (path, owner) => {
    const { app, env, web } = mountEnv('/ai');
    const request = new Request(origin + path);
    const response = await handle(request, env);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(request.url);
    expect(app).toHaveBeenCalledTimes(owner === 'mount' ? 1 : 0);
    expect(web).toHaveBeenCalledTimes(owner === 'web' ? 1 : 0);
  });

  it.each(['/ai/tmp/../chats', '/ai/tmp/%2e%2e/chats', '/ai/chats\\ref'])(
    'rejects %s when the request exposes the unparsed spelling',
    async (path) => {
      const { app, env, web } = mountEnv('/ai');
      const request = new Request(origin + path);
      Object.defineProperty(request, 'url', { value: origin + path });
      const response = await handle(request, env);
      expect(response.status).toBe(400);
      expect(app).not.toHaveBeenCalled();
      expect(web).not.toHaveBeenCalled();
    }
  );

  it('preserves encoded separators across the legacy LMS redirect and mount', async () => {
    const { app, env, web } = mountEnv('/lms', {
      GATEWAY_LMS_REDIRECTS: '1',
    });
    const path = '/w/courses/x%2Fy/tests/t?next=%2F';
    const redirect = await handle(
      new Request('https://learn.tuturuuu.com' + path),
      env
    );
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get('location')).toBe(origin + '/lms/learn' + path);
    expect(app).not.toHaveBeenCalled();
    expect(web).not.toHaveBeenCalled();

    const mounted = await handle(
      new Request(origin + '/lms/learn' + path),
      env
    );
    expect(mounted.status).toBe(200);
    expect(await mounted.text()).toBe(origin + '/lms/learn' + path);
    expect(app).toHaveBeenCalledTimes(1);
  });
});
