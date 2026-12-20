import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  docsLegacyRedirectPath,
  getLegacyDocsRedirect,
  getLegacyOfficeRedirect,
  getLegacyWikiRedirect,
  officeLegacyRedirectPath,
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
    ['/lumen/wiki', '/wiki/en/lumen'],
    ['/vi/lumen/wiki/guide', '/wiki/vi/lumen/guide'],
    ['/en/team-name/wiki/', '/wiki/en/team-name/'],
    ['/team_1/wiki/a/b%20c/_history', '/wiki/team_1/a/b%20c/_history'],
    [
      '/22222222-2222-4222-8222-222222222222/wiki',
      '/wiki/22222222-2222-4222-8222-222222222222',
    ],
    ['/tuturuuu/wiki/handbook', '/wiki/en/tuturuuu/handbook'],
  ])('maps %s to %s', (before, after) => {
    expect(wikiLegacyRedirectPath(before)).toBe(after);
  });

  it.each([
    '/api/wiki/share/exchange',
    '/wiki/s',
    '/wiki/p/space',
    '/wiki/lumen/guide',
    '/wiki/acme/space/page',
    '/api/v1/wiki/share/exchange',
    '/vi/api/wiki',
    '/%ZZ/wiki',
    '/en/wiki/p/space-ref',
    '/vi/wiki/s',
    '/wiki/tuturuuu',
    '/en/wiki/tuturuuu/platform/features/account-benefits',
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
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tasks');
    expect(getLegacyWikiRedirect(url, 'GET')).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
    expect(getLegacyWikiRedirect(url, 'GET')?.href).toBe(
      'https://tuturuuu.com/wiki/vi/acme/handbook/_new?parent=a%2Fb&ref=x&ref=y'
    );
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(getLegacyWikiRedirect(url, method)).toBeNull();
    }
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

const ITEM = '00000000-0000-4000-8000-000000000001';

describe('Slides and Sheets legacy URLs', () => {
  it.each([
    ['/acme/office/slides', 'slides', '/slides/acme'],
    ['/acme/office/slides/', 'slides', '/slides/acme'],
    ['/acme/office/slides/new', 'slides', '/slides/acme/new'],
    [`/vi/acme/office/slides/${ITEM}`, 'slides', `/slides/vi/acme/${ITEM}`],
    [
      `/en/personal/office/slides/${ITEM}/present`,
      'slides',
      `/slides/en/personal/${ITEM}/present`,
    ],
    ['/personal/office/sheets', 'sheets', '/sheets/personal'],
    ['/vi/acme/office/sheets/new', 'sheets', '/sheets/vi/acme/new'],
    [`/acme/office/sheets/${ITEM}`, 'sheets', `/sheets/acme/${ITEM}`],
  ])('maps %s to the %s mount', (before, app, path) => {
    expect(officeLegacyRedirectPath(before)).toEqual({ app, path });
  });

  it.each([
    '/acme/slides',
    '/acme/slides/deck-1',
    '/acme/office',
    '/acme/office/docs',
    '/api/office/slides',
    '/slides/acme',
    '/sheets/vi/acme/new',
    '/%2f/office/sheets',
    '/acme/office/toString',
    '/acme/office/constructor/new',
    '/acme/office/__proto__',
  ])('leaves %s alone', (path) => {
    expect(officeLegacyRedirectPath(path)).toBeNull();
  });

  it('preserves the presenter slide and every query value once the mount is live', () => {
    const url = new URL(
      `https://tuturuuu.com/vi/acme/office/slides/${ITEM}/present?slide=3&ref=a%2Fb&ref=c`
    );
    expect(getLegacyOfficeRedirect(url, 'GET')).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'slides');
    expect(getLegacyOfficeRedirect(url, 'GET')?.href).toBe(
      `https://tuturuuu.com/slides/vi/acme/${ITEM}/present?slide=3&ref=a%2Fb&ref=c`
    );
    expect(getLegacyOfficeRedirect(url, 'HEAD')).not.toBeNull();
    expect(getLegacyOfficeRedirect(url, 'POST')).toBeNull();
    expect(
      getLegacyOfficeRedirect(
        new URL(url.pathname + url.search, 'https://other.example'),
        'GET'
      )
    ).toBeNull();
  });

  it('redirects each product only when its own mount is active', () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'sheets');
    const sheets = new URL('https://tuturuuu.com/acme/office/sheets?cursor=x');
    const slides = new URL('https://tuturuuu.com/acme/office/slides');
    expect(getLegacyOfficeRedirect(sheets, 'GET')?.href).toBe(
      'https://tuturuuu.com/sheets/acme?cursor=x'
    );
    expect(getLegacyOfficeRedirect(slides, 'GET')).toBeNull();
  });
});
