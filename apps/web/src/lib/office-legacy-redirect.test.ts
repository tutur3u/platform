import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  docsLegacyRedirectPath,
  getLegacyDocsRedirect,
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

describe('Docs legacy URLs', () => {
  it.each([
    ['/acme/documents', '/docs/acme'],
    ['/acme/documents/', '/docs/acme'],
    ['/personal/documents/doc-1', '/docs/personal/doc-1'],
    ['/vi/acme/documents/doc-1', '/docs/vi/acme/doc-1'],
    ['/en/acme/documents', '/docs/en/acme'],
    ['/Acme-Team/documents/doc-1', '/docs/Acme-Team/doc-1'],
  ])('maps %s to %s', (before, after) => {
    expect(docsLegacyRedirectPath(before)).toBe(after);
  });

  it.each([
    '/documents/doc-1',
    '/en/documents/doc-1',
    '/docs',
    '/vi/docs',
    '/api/documents',
    '/api/v1/workspaces/acme/documents',
    '/acme/notes',
    '/%e0%a4%a/documents',
  ])('leaves %s alone', (path) => {
    expect(docsLegacyRedirectPath(path)).toBeNull();
  });

  it('redirects GET and HEAD only on the apex while the Docs mount is live', () => {
    const url = new URL(
      'https://tuturuuu.com/vi/acme/documents/doc-1?search=a%2Fb&tag=x&tag=y'
    );
    expect(getLegacyDocsRedirect(url, 'GET')).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'docs-app');
    for (const method of ['GET', 'HEAD']) {
      expect(getLegacyDocsRedirect(url, method)?.href).toBe(
        'https://tuturuuu.com/docs/vi/acme/doc-1?search=a%2Fb&tag=x&tag=y'
      );
    }
    expect(getLegacyDocsRedirect(url, 'POST')).toBeNull();
    expect(
      getLegacyDocsRedirect(
        new URL(url.pathname, 'https://other.example'),
        'GET'
      )
    ).toBeNull();
  });
});
