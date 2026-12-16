// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';

import { createPolarClient } from '@tuturuuu/payment/polar/server';
import {
  POLAR_API_VERSION,
  POLAR_VERSION_HEADER,
} from '@tuturuuu/payment/polar/version';
import appConfig from '../start-bridge.config';
import { resolvePayNativeProfile } from './native-profile';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('selects only Polar sandbox for the declared Pay staging profile', async () => {
  const profile = JSON.parse(
    await readFile(new URL('./staging-profile.json', import.meta.url), 'utf8')
  );
  expect(profile).toEqual(resolvePayNativeProfile('staging').vars);
  expect(profile.POLAR_SANDBOX).toBe('true');
  expect(resolvePayNativeProfile('staging').rootHost).toBe('pay.tutur3u.com');
  expect(appConfig.mounts.rootHosts).toEqual([]);
  expect(appConfig.mounts.unknownHost).toBe('reject');
  expect(profile.PAY_APP_URL).toBe('https://pay.tutur3u.com');
  expect(profile.INTERNAL_WEB_API_ORIGIN).toBe('https://web.tutur3u.com');
  expect(profile.NEXT_PUBLIC_WEB_APP_URL).toBe('https://web.tutur3u.com');
  vi.stubEnv('POLAR_SANDBOX', profile.POLAR_SANDBOX);
  vi.stubEnv('POLAR_ACCESS_TOKEN', 'disposable-sandbox-token');
  const fetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ error: 'ResourceNotFound' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      })
  );
  vi.stubGlobal('fetch', fetch);
  await createPolarClient()
    .products.get({ id: 'prod_staging_probe' })
    .catch(() => undefined);
  expect(fetch).toHaveBeenCalledTimes(1);
  const request = fetch.mock.calls[0][0];
  expect(new URL(request.url).origin).toBe('https://sandbox-api.polar.sh');
  expect(request.headers.get('authorization')).toBe(
    'Bearer disposable-sandbox-token'
  );
  expect(request.headers.get(POLAR_VERSION_HEADER)).toBe(POLAR_API_VERSION);
});
