import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('allows local Vite dev mode only outside production, test and built artifacts', () => {
    expect(
      isLocalViteDev({
        dev: true,
        mode: 'development',
        nodeEnv: 'production',
        profile: undefined,
      })
    ).toBe(true);
    expect(
      isLocalViteDev({
        dev: true,
        mode: 'development',
        nodeEnv: 'development',
        profile: 'staging',
      })
    ).toBe(true);
    expect(
      isLocalViteDev({
        dev: true,
        mode: 'development',
        nodeEnv: 'development',
        profile: 'production',
      })
    ).toBe(false);
    expect(
      isLocalViteDev({
        dev: false,
        mode: 'development',
        nodeEnv: 'development',
      })
    ).toBe(false);
    expect(
      isLocalViteDev({
        dev: true,
        mode: 'test',
        nodeEnv: 'test',
      })
    ).toBe(false);
    expect(
      isLocalViteDev({
        dev: true,
        mode: 'development',
        nodeEnv: 'test',
      })
    ).toBe(false);
  });
});
