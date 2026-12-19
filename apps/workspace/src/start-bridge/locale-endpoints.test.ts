import { matchEndpoint } from '@tuturuuu/start-bridge/endpoints';
import { describe, expect, it } from 'vitest';
import { endpoints } from './api-registry.bridge.gen';

// The next-intl rewrite addresses `[locale]` route handlers as `/en/...` or
// `/vi/...`; the bridge must reach the same handler with that locale, and
// only for real locale prefixes.
describe('/auth/recovery/confirm under a locale prefix', () => {
  const plain = matchEndpoint(endpoints, '/auth/recovery/confirm');

  it('is registered with a stripped [locale]', () => {
    expect(plain?.endpoint.pattern).toBe('/auth/recovery/confirm');
    expect(plain?.params).toEqual({ locale: 'en' });
  });

  it.each(['en', 'vi'])('reaches the same handler under /%s', (locale) => {
    const match = matchEndpoint(endpoints, `/${locale}/auth/recovery/confirm`);
    expect(match?.endpoint).toBe(plain?.endpoint);
    expect(match?.params).toEqual({ locale });
  });

  it.each(['fr', 'xx', 'EN', 'vi/vi', 'api'])(
    'does not reach it under /%s',
    (prefix) => {
      expect(
        matchEndpoint(endpoints, `/${prefix}/auth/recovery/confirm`)?.endpoint
      ).not.toBe(plain?.endpoint);
    }
  );
});
