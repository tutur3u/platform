// @vitest-environment node
import { resolveAppBase } from '@tuturuuu/start-bridge/mounts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_WEB_API_ORIGIN,
  resolveWebApiOrigin,
} from './start-bridge.config';

async function loadBuild(profile?: string, loopback?: string) {
  vi.resetModules();
  vi.stubEnv('VITE_LETTIN_NATIVE_PROFILE', profile);
  vi.stubEnv('VITE_LETTIN_E2E_LOOPBACK', loopback);
  return import('./start-bridge.config');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('lettin resolveWebApiOrigin', () => {
  it('defaults to https://tuturuuu.com when unset', () => {
    expect(resolveWebApiOrigin({})).toBe(DEFAULT_WEB_API_ORIGIN);
  });

  it('admits allowlisted https Web origins and extra configured hosts', () => {
    expect(
      resolveWebApiOrigin({ INTERNAL_WEB_API_ORIGIN: 'https://tuturuuu.com' })
    ).toBe('https://tuturuuu.com');
    expect(
      resolveWebApiOrigin({
        INTERNAL_WEB_API_ORIGIN: 'https://web-api.tuturuuu.com',
      })
    ).toBe('https://web-api.tuturuuu.com');
    expect(
      resolveWebApiOrigin({
        INTERNAL_WEB_API_ORIGIN: 'https://central.invalid',
        TUTURUUU_WEB_API_HOSTS: 'central.invalid',
      })
    ).toBe('https://central.invalid');
  });

  it.each([
    '',
    'http://tuturuuu.com',
    'https://evil.example.com',
    'https://tuturuuu.com:8443',
    'https://user:pass@tuturuuu.com',
    'https://tuturuuu.com/api',
    'https://tuturuuu.com?x=1',
    'https://tuturuuu.com#frag',
    'not-a-url',
  ])('refuses invalid or unlisted origin %j', (value) => {
    expect(() =>
      resolveWebApiOrigin({ INTERNAL_WEB_API_ORIGIN: value })
    ).toThrow();
  });
});

describe('lettin local dev server', () => {
  it('admits a loopback Web app and nothing else new', () => {
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    for (const origin of [
      'http://localhost:7803',
      'https://tuturuuu.localhost',
    ])
      expect(resolveWebApiOrigin({ INTERNAL_WEB_API_ORIGIN: origin })).toBe(
        origin
      );
    for (const origin of [
      'http://tuturuuu.com',
      'https://localhost.example.com',
    ])
      expect(() =>
        resolveWebApiOrigin({ INTERNAL_WEB_API_ORIGIN: origin })
      ).toThrow();
  });
});

describe('lettin loopback E2E build', () => {
  const answers = (
    { default: config }: Awaited<ReturnType<typeof loadBuild>>,
    url: string
  ) =>
    resolveAppBase(new URL(url), {
      // The defaults of cloudflare/worker.ts, then the app's own options.
      app: 'lettin',
      rootHosts: ['lettin.tuturuuu.com'],
      mountHosts: ['tuturuuu.com'],
      basePath: '/lettin',
      ...config.mounts,
    }) !== null;
  const local = ['http://localhost:7833/login', 'http://127.0.0.1:7833/login'];

  it.each([
    [undefined, undefined],
    ['staging', undefined],
    ['staging', 'true'],
    ['production', undefined],
    ['production', '1'],
    [undefined, '1'],
  ])('stays off for profile %s with flag %s', async (profile, loopback) => {
    const build = await loadBuild(profile, loopback);
    expect(build.default.mounts).toEqual({ unknownHost: 'reject' });
    expect(answers(build, 'https://lettin.tuturuuu.com/login')).toBe(true);
    for (const url of local) expect(answers(build, url)).toBe(false);
    for (const origin of ['http://127.0.0.1:7803', 'http://localhost:7803'])
      expect(() =>
        build.resolveWebApiOrigin({
          INTERNAL_WEB_API_ORIGIN: origin,
          TUTURUUU_WEB_API_HOSTS: '127.0.0.1,localhost',
        })
      ).toThrow();
  });

  it('is not switched on by runtime variables', async () => {
    const build = await loadBuild('production');
    vi.stubEnv('VITE_LETTIN_NATIVE_PROFILE', 'staging');
    vi.stubEnv('VITE_LETTIN_E2E_LOOPBACK', '1');
    expect(() =>
      build.resolveWebApiOrigin({
        INTERNAL_WEB_API_ORIGIN: 'http://127.0.0.1:7803',
      })
    ).toThrow();
  });

  it('answers only its own local address and local Web', async () => {
    const build = await loadBuild('staging', '1');
    for (const url of local) expect(answers(build, url)).toBe(true);
    for (const url of ['http://localhost:7834/', 'http://10.0.0.5:7833/'])
      expect(answers(build, url)).toBe(false);
    expect(
      build.resolveWebApiOrigin({
        INTERNAL_WEB_API_ORIGIN: 'http://127.0.0.1:7803',
      })
    ).toBe('http://127.0.0.1:7803');
    for (const origin of [
      undefined,
      'https://tuturuuu.com',
      'http://127.0.0.1:9999',
    ])
      expect(() =>
        build.resolveWebApiOrigin({ INTERNAL_WEB_API_ORIGIN: origin })
      ).toThrow(/local Web origin/u);
  });
});
