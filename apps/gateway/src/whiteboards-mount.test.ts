import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error: the dependency-free CLI module ships no declarations.
import { readCommittedConfig } from '../../../scripts/active-app-mounts.mjs';
import { manifest } from './manifest';
import { withWebRest } from './web-rest.test-helper';
import { type CacheLike, createHandler, type Env } from './worker';

class MemoryCache implements CacheLike {
  entries = new Map<string, Response>();
  async match(request: Request) {
    return this.entries.get(request.url)?.clone();
  }
  async put(request: Request, response: Response) {
    this.entries.set(request.url, response);
  }
}

/** The committed gateway config, without the apex activation batch. */
function committedConfig() {
  return readCommittedConfig(false) as {
    vars: Record<string, string>;
    services: Array<{ binding: string; service: string }>;
  };
}

function committedEnv() {
  const config = committedConfig();
  const mounted = vi.fn(async (request: Request) => new Response(request.url));
  const web = vi.fn(async () => new Response('web'));
  vi.stubGlobal('fetch', web);
  const env = {
    PUBLIC_HOST: 'tuturuuu.com',
    ...withWebRest(),
    GATEWAY_MOUNTED_PATHS: config.vars.GATEWAY_MOUNTED_PATHS,
    MOUNT_WHITEBOARDS: { fetch: mounted },
  } as unknown as Env;
  return { config, env, mounted, web };
}

function handler() {
  const cache = new MemoryCache();
  return createHandler({ cache: () => cache, now: () => 0, manifest });
}

afterEach(() => vi.unstubAllGlobals());

describe('Whiteboards mount in the committed gateway config', () => {
  it('binds MOUNT_WHITEBOARDS to the Whiteboards Worker', () => {
    const { config } = committedEnv();
    expect(
      config.services.filter(({ binding }) => binding === 'MOUNT_WHITEBOARDS')
    ).toEqual([
      { binding: 'MOUNT_WHITEBOARDS', service: 'tuturuuu-whiteboards' },
    ]);
  });

  it.each([
    '/whiteboards',
    '/whiteboards/',
    '/whiteboards?ref=a%2Fb',
    '/whiteboards/personal',
    '/whiteboards/personal/board-1?view=grid',
    '/whiteboards/en/personal',
    '/whiteboards/_next/static/chunk.js',
  ])('serves %s from the Whiteboards Worker, never Web', async (path) => {
    const { env, mounted, web } = committedEnv();
    const url = `https://tuturuuu.com${path}`;
    const response = await handler()(new Request(url), env);
    expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
    expect(await response.text()).toBe(url);
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(web).not.toHaveBeenCalled();
  });

  it.each(['/whiteboardsx', '/personal/whiteboards'])(
    'leaves the lookalike path %s with Web',
    async (path) => {
      const { env, mounted, web } = committedEnv();
      const response = await handler()(
        new Request(`https://tuturuuu.com${path}`),
        env
      );
      expect(await response.text()).toBe('web');
      expect(mounted).not.toHaveBeenCalled();
      expect(web).toHaveBeenCalledTimes(1);
    }
  );
});
