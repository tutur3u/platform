// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import viteConfig from '../vite.config.mts';
import { isLocalViteDev, REQUIRED_SECRETS, startupRefusal } from './startup';

const secrets = Object.fromEntries(
  REQUIRED_SECRETS.map((name) => [name, 'fixture'])
);

describe('storefront Worker startup', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([undefined, '', '0', '1'])(
    'refuses missing secrets with flag %s',
    (flag) => {
      const response = startupRefusal({ TUTURUUU_REQUIRE_SECRETS: flag });
      expect(response?.status).toBe(503);
      expect(response?.headers.get('Cache-Control')).toBe('no-store');
    }
  );

  it.each(REQUIRED_SECRETS)('requires %s without a runtime flag', (name) => {
    for (const value of [undefined, '', ' \t\n']) {
      expect(startupRefusal({ ...secrets, [name]: value })?.status).toBe(503);
    }
  });

  it('serves when every required secret is set without a runtime flag', () => {
    expect(startupRefusal(secrets)).toBeNull();
  });

  it('refuses a non-production build even with all secrets set', () => {
    vi.stubEnv('NODE_ENV', 'test');
    expect(startupRefusal(secrets)?.status).toBe(503);
  });

  it('still validates secrets in a development-mode build (serve flag is false)', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const buildConfig =
      typeof viteConfig === 'function'
        ? viteConfig({
            command: 'build',
            mode: 'development',
            isSsrBuild: false,
            isPreview: false,
          })
        : viteConfig;
    expect(
      (buildConfig as { define?: Record<string, string> }).define
        ?.__STOREFRONT_VITE_SERVE__
    ).toBe('false');
    expect(startupRefusal({})?.status).toBe(503);
    expect(startupRefusal(secrets)?.status).toBe(503);
  });

  it('defines __STOREFRONT_VITE_SERVE__ true only for non-preview serve', () => {
    const serveConfig =
      typeof viteConfig === 'function'
        ? viteConfig({
            command: 'serve',
            mode: 'development',
            isSsrBuild: false,
            isPreview: false,
          })
        : viteConfig;
    const previewConfig =
      typeof viteConfig === 'function'
        ? viteConfig({
            command: 'serve',
            mode: 'production',
            isSsrBuild: false,
            isPreview: true,
          })
        : viteConfig;
    expect(
      (serveConfig as { define?: Record<string, string> }).define
        ?.__STOREFRONT_VITE_SERVE__
    ).toBe('true');
    expect(
      (previewConfig as { define?: Record<string, string> }).define
        ?.__STOREFRONT_VITE_SERVE__
    ).toBe('false');
  });

  it('allows local Vite dev mode only when serve is true outside production and test', () => {
    expect(
      isLocalViteDev({
        serve: true,
        nodeEnv: 'production',
        profile: undefined,
      })
    ).toBe(true);
    expect(
      isLocalViteDev({
        serve: true,
        nodeEnv: 'development',
        profile: 'staging',
      })
    ).toBe(true);
    expect(
      isLocalViteDev({
        serve: true,
        nodeEnv: 'development',
        profile: 'production',
      })
    ).toBe(false);
    expect(
      isLocalViteDev({
        serve: false,
        nodeEnv: 'development',
        profile: 'staging',
      })
    ).toBe(false);
    expect(
      isLocalViteDev({
        serve: true,
        nodeEnv: 'test',
      })
    ).toBe(false);
  });
});
