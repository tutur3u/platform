import { matchEndpoint } from '@tuturuuu/start-bridge/endpoints';
import { describe, expect, it } from 'vitest';
import { endpoints } from './api-registry.bridge.gen';

// The next-intl rewrite addresses `[locale]` route handlers as `/en/...` or
// `/vi/...`; the bridge must reach the same handler with that locale, and
// only for real locale prefixes.
describe('/r/[code]/preview under a locale prefix', () => {
  const plain = matchEndpoint(endpoints, '/r/abc/preview');

  it('is registered with a stripped [locale]', () => {
    expect(plain?.endpoint.pattern).toBe('/r/[code]/preview');
    expect(plain?.params).toEqual({ locale: 'en', code: 'abc' });
  });

  it.each(['en', 'vi'])('reaches the same handler under /%s', (locale) => {
    const match = matchEndpoint(endpoints, `/${locale}/r/abc/preview`);
    expect(match?.endpoint).toBe(plain?.endpoint);
    expect(match?.params).toEqual({ locale, code: 'abc' });
  });

  it.each(['fr', 'xx', 'EN', 'vi/vi', 'api'])(
    'does not reach it under /%s',
    (prefix) => {
      expect(
        matchEndpoint(endpoints, `/${prefix}/r/abc/preview`)?.endpoint
      ).not.toBe(plain?.endpoint);
    }
  );
});
