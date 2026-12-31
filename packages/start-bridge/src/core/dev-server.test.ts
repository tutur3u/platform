import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isLocalDevServer,
  isLocalDevUrl,
  isLoopbackHostname,
} from './dev-server';
import { resolveAppBase } from './mounts';

const app = {
  app: 'meet',
  rootHosts: ['meet.tuturuuu.com'],
  mountHosts: ['tuturuuu.com'],
  basePath: '/meet',
  unknownHost: 'reject' as const,
};
const at = (url: string) => resolveAppBase(new URL(url), app);

const LOCAL = [
  'http://localhost:7825/en',
  'http://LOCALHOST:7825/en',
  'http://127.0.0.1:3000/',
  'http://[::1]:3000/',
  'http://meet.tuturuuu.localhost:1355/',
];
const FOREIGN = [
  'http://foreign.example/',
  'http://localhost.foreign.example/',
  'http://127.0.0.1.foreign.example/',
  'http://notlocalhost/',
  'http://0.0.0.0:3000/',
  'http://192.168.1.10:3000/',
  'http://tuturuuu.com/other',
  'https://localhost:3000/',
];

describe('addresses of the local dev server', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('accepts loopback addresses while the dev server runs', () => {
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    expect(isLocalDevServer()).toBe(true);
    for (const url of LOCAL)
      expect(at(url), url).toEqual({ mode: 'root', basePath: '' });
    for (const url of FOREIGN) expect(at(url), url).toBeNull();
    expect(at('https://tuturuuu.com/meet/r')?.basePath).toBe('/meet');
  });

  it.each([undefined, false, 'true', 1])(
    'refuses loopback addresses when the constant is %s, whatever the environment says',
    (constant) => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('__START_BRIDGE_DEV_SERVER__', 'true');
      if (constant !== undefined)
        vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', constant);
      expect(isLocalDevServer()).toBe(false);
      for (const url of LOCAL) {
        expect(isLocalDevUrl(new URL(url)), url).toBe(false);
        expect(at(url), url).toBeNull();
      }
    }
  );

  it('matches whole loopback names only', () => {
    expect(isLoopbackHostname('localhost')).toBe(true);
    expect(isLoopbackHostname('evil-localhost')).toBe(false);
    expect(isLoopbackHostname('')).toBe(false);
  });
});
