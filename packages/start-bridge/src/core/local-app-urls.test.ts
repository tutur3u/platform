import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { developerWebOrigin, localDevAppUrls } from './local-app-urls';

beforeEach(() => {
  for (const name of [
    'INTERNAL_WEB_API_ORIGIN',
    'WEB_APP_URL',
    'NEXT_PUBLIC_WEB_APP_URL',
    'PORTLESS_URL',
  ])
    vi.stubEnv(name, '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('developerWebOrigin', () => {
  it('is the local Web app, whatever NODE_ENV or Vercel says', () => {
    for (const env of [{}, { NODE_ENV: 'production' }, { VERCEL: '1' }])
      expect(developerWebOrigin(env)).toBe('https://tuturuuu.localhost');
  });

  it('is the first Web address the environment names', () => {
    expect(
      developerWebOrigin({
        INTERNAL_WEB_API_ORIGIN: 'http://localhost:7803',
        WEB_APP_URL: 'https://tuturuuu.localhost',
      })
    ).toBe('http://localhost:7803');
  });

  it('skips the address of another app', () => {
    expect(
      developerWebOrigin({ WEB_APP_URL: 'https://sheets.tuturuuu.com' })
    ).toBe('https://tuturuuu.localhost');
  });
});

describe('localDevAppUrls', () => {
  it('names the local app and Web in the dev server', () => {
    vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', true);
    expect(localDevAppUrls('sheets')).toEqual({
      appUrl: 'https://sheets.tuturuuu.localhost',
      webUrl: 'https://tuturuuu.localhost',
    });
  });

  it.each([undefined, false])(
    'names nothing when the dev constant is %s, even with local settings',
    (constant) => {
      if (constant !== undefined)
        vi.stubGlobal('__START_BRIDGE_DEV_SERVER__', constant);
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('INTERNAL_WEB_API_ORIGIN', 'http://localhost:7803');
      expect(localDevAppUrls('sheets')).toBeUndefined();
    }
  );
});
