import { readdirSync } from 'node:fs';
import {
  matchMountWebPath,
  WEB_OWNED_MOUNT_SUBPATHS,
} from '../../../gateway/src/mount-web-paths';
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
    ['/acme/wiki/space', '/wiki/acme/space'],
    ['/en-US/wiki', '/wiki/en-US'],
    ['/ACME/wiki/a%25b', '/wiki/ACME/a%25b'],
    ['/acme/wiki//', '/wiki/acme'],
    ['/acme/wiki/space/page///', '/wiki/acme/space/page'],
    ['/vi/acme/wiki/handbook/guide/_edit', '/wiki/acme/handbook/guide/_edit'],
    ['/personal/wiki/handbook/_new', '/wiki/personal/handbook/_new'],
    ['/internal/wiki', '/wiki/internal'],
    ['/en/team-name/wiki/', '/wiki/team-name'],
    ['/team_1/wiki/a/b%20c/_history', '/wiki/team_1/a/b%20c/_history'],
    [
      '/22222222-2222-4222-8222-222222222222/wiki',
      '/wiki/22222222-2222-4222-8222-222222222222',
    ],
  ])('maps %s to %s', (before, after) => {
    const target = wikiLegacyRedirectPath(before);
    expect(target).toBe(after);
    if (target)
      expect(
        matchMountWebPath('https://tuturuuu.com' + target, target, '/wiki')
      ).toBe('mount');
  });

  it.each([
    '/api/wiki/share/exchange',
    ...[
      'u',
      'users',
      'changelog',
      'invite',
      'documents',
      'design',
      'share',
      'serwist',
      'auth',
      'assets',
      'media',
      'services',
      'outsourcing',
      'WIKI',
      'LUMEN',
      '%6cumen',
      'P',
      'S',
      'tuturuuu',
    ].map((segment) => `/${segment}/wiki/123`),
    '/en/wiki/wiki',
    'xacme/wiki',
    '/acme/wiki//space',
    '/acme/wiki/a//page',
    '/acme/wiki/./page',
    '/acme/wiki/../../p/secret',
    '/acme/wiki/%2e%2E/p/secret',
    '/acme/wiki/%252e%252e/p/secret',
    '/acme/wiki/%0d%0a',
    '/acme/wiki/%0A',
    '/acme/wiki/\r\n',
    '/acme/wiki/\\secret',
    '/acme/wiki/%5c',
    '/acme/wiki/%5C',
    '/acme/wiki/%2F',
    '/acme/wiki/%zz',
    '//evil.com/wiki',
    '/\\evil.com/wiki',
    '/%2f%2fevil.com/wiki',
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

  it('strips a long run of trailing slashes', () => {
    expect(
      wikiLegacyRedirectPath('/acme/wiki/space' + '/'.repeat(50_000))
    ).toBe('/wiki/acme/space');
  });

  it.each([
    '..;',
    'page%3bfoo',
    '%ef%bc%8e',
    '%ef%bc%8f',
    '%ef%bc%bc',
    '%e2%80%a5',
    '%25u002e',
    'tail%20',
    'tail.',
    '%61lias',
  ])('rejects %s with the same decision as the gateway', (segment) => {
    const target = '/wiki/acme/' + segment;
    expect(
      matchMountWebPath('https://tuturuuu.com' + target, target, '/wiki')
    ).toBe('invalid');
    expect(wikiLegacyRedirectPath('/acme/wiki/' + segment)).toBeNull();
  });

  it('leaves every static Web route with Web', () => {
    const files = readdirSync(new URL('../app/', import.meta.url), {
      encoding: 'utf8',
      recursive: true,
    });
    const roots = new Set(
      files
        .filter((file) => /\/(page|route)\.[jt]sx?$/.test(file))
        .map((file) =>
          file
            .split('/')
            .find(
              (segment) =>
                segment !== '[locale]' &&
                !segment.startsWith('(') &&
                !segment.startsWith('@')
            )
        )
    );
    expect(roots.has('documents')).toBe(true);
    for (const root of roots) {
      if (
        !root ||
        root.startsWith('[') ||
        root === 'personal' ||
        root === 'internal'
      )
        continue;
      expect(wikiLegacyRedirectPath(`/${root}/wiki`), root).toBeNull();
    }
  });

  it('never targets Web-owned subtrees after locale normalization', () => {
    for (const path of WEB_OWNED_MOUNT_SUBPATHS.filter((path) =>
      path.startsWith('/wiki/')
    )) {
      const handle = path.slice('/wiki/'.length);
      for (const prefix of ['', '/vi', '/en']) {
        expect(wikiLegacyRedirectPath(`${prefix}/${handle}/wiki`)).toBeNull();
      }
    }
  });

  it('preserves only the search on a same-origin document navigation', () => {
    const url =
      'https://tuturuuu.com/vi/acme/wiki/handbook/_new?parent=a%2Fb&ref=x&ref=y';
    const headers = {
      accept: 'text/html',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
    };
    const request = new Request(url, { headers });
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tasks');
    expect(getLegacyWikiRedirect(request)).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
    expect(getLegacyWikiRedirect(request)?.href).toBe(
      'https://tuturuuu.com/wiki/acme/handbook/_new?parent=a%2Fb&ref=x&ref=y'
    );
    expect(getLegacyWikiRedirect(new Request(url))).toBeNull();
    expect(
      getLegacyWikiRedirect(
        new Request(url, { headers: { accept: 'text/html' } })
      )
    ).toBeNull();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(
        getLegacyWikiRedirect(new Request(url, { method, headers }))
      ).toBeNull();
    }
    expect(
      getLegacyWikiRedirect(
        new Request(url.replace('tuturuuu.com', 'other.example'), { headers })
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
