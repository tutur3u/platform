import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getLegacyWikiRedirect,
  wikiLegacyRedirectPath,
} from './office-legacy-redirect';

afterEach(() => vi.unstubAllEnvs());

describe('Wiki legacy URLs', () => {
  it.each([
    ['/acme/wiki', '/wiki/acme'],
    [
      '/vi/acme/wiki/handbook/guide/_edit',
      '/wiki/vi/acme/handbook/guide/_edit',
    ],
    ['/personal/wiki/handbook/_new', '/wiki/personal/handbook/_new'],
    ['/p/wiki/handbook/guide', '/wiki/en/p/handbook/guide'],
    ['/s/wiki', '/wiki/en/s'],
  ])('maps %s to %s', (before, after) => {
    expect(wikiLegacyRedirectPath(before)).toBe(after);
  });

  it.each([
    '/api/wiki/share/exchange',
    '/wiki/s',
    '/en/wiki/p/space-ref',
    '/vi/wiki/s',
    '/workshops/edufest-2026/prep',
    '/wiki/wiki',
    '/%2f/wiki',
  ])('leaves %s alone', (path) => {
    expect(wikiLegacyRedirectPath(path)).toBeNull();
  });

  it('preserves encoded and repeated query values when the apex mount is live', () => {
    const url = new URL(
      'https://tuturuuu.com/vi/acme/wiki/handbook/_new?parent=a%2Fb&ref=x&ref=y'
    );
    expect(getLegacyWikiRedirect(url, 'GET')).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
    expect(getLegacyWikiRedirect(url, 'GET')?.href).toBe(
      'https://tuturuuu.com/wiki/vi/acme/handbook/_new?parent=a%2Fb&ref=x&ref=y'
    );
    expect(getLegacyWikiRedirect(url, 'POST')).toBeNull();
    expect(
      getLegacyWikiRedirect(
        new URL(url.pathname, 'https://other.example'),
        'GET'
      )
    ).toBeNull();
  });
});
