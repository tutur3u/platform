import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { afterEach, expect, it, vi } from 'vitest';
import config from '../../start-bridge.config';

const mounts = { app: 'git', rootHosts: [], ...config.mounts };
const resolve = (url: string) => resolveAppBase(new URL(url), mounts);

afterEach(() => vi.unstubAllGlobals());

it('serves loopback addresses only in the running dev server', () => {
  const local = [
    'http://127.0.0.1:3000/tutur3u/platform',
    'http://localhost:3000/tutur3u/platform',
  ];
  for (const url of local) expect(resolve(url)).toBeNull();
  vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
  for (const url of local)
    expect(resolve(url)).toEqual({ mode: 'root', basePath: '' });
  expect(resolve('http://foreign.example/tutur3u/platform')).toBeNull();
});
