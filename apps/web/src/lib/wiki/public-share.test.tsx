// @vitest-environment node
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { ROOT_LUMEN_SPACE_ID } from '@tuturuuu/wiki-core/source';
import {
  PublicDocsWikiReader,
  PublicWikiReader,
} from '../../app/[locale]/(marketing)/wiki/_components/public-wiki-reader';
import { POST } from '../../app/api/v1/wiki/share/exchange/route';
import {
  authorizePublicWikiReader,
  publicWikiNotFound,
  resolvePublicDocsSpace,
  WIKI_READER_COOKIE,
} from './public-share';
import {
  PUBLIC_DOCS_BASE_PATH,
  PUBLIC_LUMEN_BASE_PATH,
} from './public-share-policy';
import { handlePublicWikiRequest } from './public-share-proxy';
import { proxyPublicPageRequest } from '../public-page-proxy';
import { createWikiShareToken } from './share-token';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  cookies: vi.fn(),
  listWikiPages: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: mocks.cookies }));
vi.mock('./db', () => ({
  wikiDb: () =>
    createClient('https://wiki-db.example', 'service-fixture', {
      auth: { persistSession: false },
      global: { fetch: mocks.fetch },
    }).schema('private'),
}));
vi.mock('../web-app-origin', () => ({ WEB_APP_URL: 'https://tuturuuu.com' }));
vi.mock('./pages', async (original) => ({
  ...(await original<typeof import('./pages')>()),
  listWikiPages: mocks.listWikiPages,
}));
vi.mock('next-intl/server', () => ({
  getMessages: async () => ({
    wiki: {
      on_this_page: 'On this page',
      tree: {
        label: 'Pages',
        collapse: 'Collapse',
        expand: 'Expand',
        actions: 'Actions',
        more: 'More',
        copy_link: 'Copy link',
      },
    },
  }),
  getTranslations: async () => () => 'Pages',
}));

const id = '4f9e8d7c-6811-4231-a7cd-22faefa18756';
const otherId = '34f9ed9a-b4c1-43b4-ad34-42439ed999dc';
const token = createWikiShareToken(id);
const base = `/wiki/p/${id}`;
const space = {
  id,
  slug: 'handbook',
  title: 'Protected handbook',
  description: 'A protected description',
  visibility: 'public',
  archived_at: null as string | null,
  share_token: token as string | null,
};
const page = {
  space_id: id,
  archived_at: null as string | null,
  id: 'page-1',
  path: 'guides/setup',
  title: 'Protected page title',
  body_md: '## Setup\n\nFollow [[guides/next|Next step]].',
  position: 1,
  icon: null,
};

const origin = 'https://tuturuuu.com';
const exchangeUrl = `${origin}/api/v1/wiki/share/exchange`;

function exchange(
  candidate = token,
  {
    from = origin,
    type = 'application/json',
    fetchSite = 'same-origin',
    url = exchangeUrl,
    forwardedHost,
  }: {
    from?: string;
    type?: string;
    fetchSite?: string | null;
    url?: string;
    forwardedHost?: string;
  } = {}
) {
  return POST(
    new NextRequest(url, {
      method: 'POST',
      headers: {
        Origin: from,
        'Content-Type': type,
        ...(fetchSite !== null && { 'Sec-Fetch-Site': fetchSite }),
        ...(forwardedHost && { 'X-Forwarded-Host': forwardedHost }),
      },
      body: JSON.stringify({ token: candidate, locale: 'en' }),
    })
  );
}

function readerRequest(grant: string | undefined, pathname = base) {
  return new NextRequest(`https://tuturuuu.com${pathname}`, {
    headers: grant ? { Cookie: `${WIKI_READER_COOKIE}=${grant}` } : {},
  });
}

async function expectSame404(response: Response) {
  expect(response.status).toBe(404);
  expect(Object.fromEntries(response.headers)).toEqual(
    Object.fromEntries(publicWikiNotFound().headers)
  );
  expect(await response.text()).toBe('');
}

beforeEach(() => {
  Object.assign(space, {
    archived_at: null,
    visibility: 'public',
    share_token: token,
  });
  page.archived_at = null;
  mocks.fetch.mockImplementation(async (input) => {
    const url = new URL(String(input));
    const q = url.searchParams;
    if (url.pathname.endsWith('/wiki_page_redirects')) return Response.json([]);
    if (url.pathname.endsWith('/wiki_pages')) {
      const visible =
        q.get('space_id') === `eq.${page.space_id}` &&
        q.get('path') === `eq.${page.path}` &&
        (q.get('archived_at') !== 'is.null' || page.archived_at === null);
      return Response.json(visible ? [page] : []);
    }
    const eligible =
      q.get('id') === `eq.${space.id}` &&
      q.get('visibility') === `eq.${space.visibility}` &&
      q.get('archived_at') === 'is.null' &&
      space.archived_at === null;
    return Response.json(eligible ? [space] : []);
  });
  mocks.listWikiPages.mockResolvedValue([page]);
});
afterEach(() => vi.clearAllMocks());

describe('anonymous public Wiki share', () => {
  it('sets a scoped session cookie and returns a token-free reader URL', async () => {
    const response = await exchange();
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(await response.json()).toEqual({ href: base });
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(String(mocks.fetch.mock.calls[0]?.[0])).not.toContain(token);

    const cookie = response.cookies.get(WIKI_READER_COOKIE);
    expect(cookie).toEqual(
      expect.objectContaining({
        path: base,
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
      })
    );
    expect(cookie?.value).not.toBe(token);
    expect(response.headers.get('set-cookie')).not.toContain(token);

    const gate = await proxyPublicPageRequest(readerRequest(cookie?.value));
    expect(gate?.status).toBe(200);
    expect(gate?.headers.get('cache-control')).toBe('private, no-store');
    expect(gate?.headers.get('referrer-policy')).toBe('no-referrer');

    mocks.cookies.mockResolvedValue({ get: () => cookie });
    const view = await PublicWikiReader({
      params: Promise.resolve({
        locale: 'en',
        spaceRef: id,
        path: ['guides', 'setup'],
      }),
    });
    const html = renderToStaticMarkup(view);
    expect(html).toContain('Protected page title');
    expect(html).toContain(`href="${base}/guides/next"`);
    expect(html).not.toContain(token);
    expect(html).not.toContain(cookie?.value);
    expect(html).not.toContain('/wiki/s/');
    // Reader links carry no locale prefix; the locale middleware picks the language.
    expect(html).not.toMatch(/href="\/(?:en|vi)\//);
  });

  it('returns an empty 404 for missing spaces and incorrect tokens', async () => {
    await expectSame404(await exchange(createWikiShareToken(otherId)));
    await expectSame404(await exchange(createWikiShareToken(id)));
    await expectSame404(await exchange('malformed'));
    expect(
      mocks.fetch.mock.calls.some(([url]) =>
        String(url).includes('/wiki_pages?')
      )
    ).toBe(false);
    expect(mocks.listWikiPages).not.toHaveBeenCalled();
  });

  it('rejects cross-origin and non-JSON posts before accessing the database', async () => {
    expect(
      (await exchange(token, { from: 'https://other.example' })).status
    ).toBe(403);
    expect((await exchange(token, { from: 'null' })).status).toBe(403);
    expect((await exchange(token, { type: 'text/plain' })).status).toBe(415);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('rejects a present empty Fetch Metadata header before looking up the token', async () => {
    expect((await exchange(token, { fetchSite: '' })).status).toBe(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect((await exchange(token, { fetchSite: null })).status).toBe(200);
  });

  it('requires the canonical origin through an origin alias', async () => {
    const alias = 'https://origin.tuturuuu.com';
    const url = `${alias}/api/v1/wiki/share/exchange`;
    expect((await exchange(token, { url, from: alias })).status).toBe(403);
    expect(
      (
        await exchange(token, {
          url,
          from: 'https://other.example',
          forwardedHost: 'other.example',
        })
      ).status
    ).toBe(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect((await exchange(token, { url })).status).toBe(200);
  });

  it('returns a real 404 for invalid, missing, and archived subpages before rendering', async () => {
    const response = await exchange();
    const grant = response.cookies.get(WIKI_READER_COOKIE)?.value;
    expect(grant).toBeTruthy();
    mocks.fetch.mockClear();

    for (const path of ['guides/Invalid', 'guides%2Fsetup', 'guides/%ZZ']) {
      expect(
        await proxyPublicPageRequest(readerRequest(grant, `${base}/${path}`))
      ).toMatchObject({ status: 404 });
    }
    expect(mocks.fetch).not.toHaveBeenCalled();

    const missing = await proxyPublicPageRequest(
      readerRequest(grant, `${base}/guides/missing`)
    );
    if (!missing) throw new Error('Expected a Wiki response');
    await expectSame404(missing);

    const existing = await proxyPublicPageRequest(
      readerRequest(grant, `${base}/guides/setup`)
    );
    expect(existing?.status).toBe(200);

    page.archived_at = '2026-11-29T03:30:00Z';
    const archived = await proxyPublicPageRequest(
      readerRequest(grant, `${base}/guides/setup`)
    );
    if (!archived) throw new Error('Expected a Wiki response');
    await expectSame404(archived);
    expect(mocks.listWikiPages).not.toHaveBeenCalled();
  });

  it('serves the fragment landing page and rejects legacy URLs without a lookup', async () => {
    const landing = await proxyPublicPageRequest(
      readerRequest(undefined, '/en/wiki/s')
    );
    expect(landing?.status).toBe(200);
    expect(landing?.headers.get('referrer-policy')).toBe('no-referrer');
    for (const path of [
      `/en/wiki/s/${token}`,
      `/en/wiki/s/${token}/guides/setup`,
      `/en/wiki/s?token=${token}`,
      '/en/wiki/s?campaign=public',
      '/en/wiki/s?empty',
    ]) {
      const response = await proxyPublicPageRequest(
        readerRequest(undefined, path)
      );
      expect(response).not.toBeNull();
      if (response) await expectSame404(response);
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['revoked', { share_token: null }],
    ['regenerated', { share_token: createWikiShareToken(id) }],
    ['workspace', { visibility: 'workspace' }],
    ['authenticated', { visibility: 'authenticated' }],
    ['restricted', { visibility: 'restricted' }],
    ['archived', { archived_at: '2026-11-29T03:30:00Z' }],
  ] as const)(
    'denies an exchanged cookie when the link is %s',
    async (_state, change) => {
      const response = await exchange();
      const grant = response.cookies.get(WIKI_READER_COOKIE)?.value;
      expect(grant).toBeTruthy();
      Object.assign(space, change);
      await expectSame404(await exchange());
      const gate = await proxyPublicPageRequest(readerRequest(grant));
      expect(gate).not.toBeNull();
      if (gate) await expectSame404(gate);
      expect(await authorizePublicWikiReader(id, grant)).toBeNull();
      expect(
        mocks.fetch.mock.calls.some(([url]) =>
          String(url).includes('/wiki_pages?')
        )
      ).toBe(false);
    }
  );

  it('does not accept a share token itself or a grant scoped to another space', async () => {
    const response = await exchange();
    const grant = response.cookies.get(WIKI_READER_COOKIE)?.value;
    for (const request of [
      readerRequest(undefined),
      readerRequest(token),
      readerRequest(grant, `/en/wiki/p/${otherId}`),
    ]) {
      const gate = await proxyPublicPageRequest(request);
      expect(gate).not.toBeNull();
      if (gate) await expectSame404(gate);
    }
  });
});

describe('anonymous public docs route (/wiki/tuturuuu)', () => {
  const docsSpaceId = '9a7c2d1e-5310-4a8b-9f44-81e3f2b6c012';
  const docsShareToken = createWikiShareToken(docsSpaceId);
  const docsSpace = {
    id: docsSpaceId,
    ws_id: ROOT_WORKSPACE_ID,
    slug: 'public-docs',
    title: 'Tuturuuu Documentation',
    description: 'Public documentation space',
    visibility: 'public',
    archived_at: null as string | null,
    share_token: docsShareToken as string | null,
    absent: false,
  };
  const docsPage = {
    space_id: docsSpaceId,
    archived_at: null as string | null,
    id: 'docs-page-1',
    path: 'platform/features/account-benefits',
    title: 'Account Benefits',
    body_md:
      '## Overview\n\nSee [[public-docs:learn/experiments/ai-chat|AI Chat]] and [[developer-docs:build/setup|Internal]].',
    position: 1,
    icon: null,
  };

  beforeEach(() => {
    Object.assign(docsSpace, {
      ws_id: ROOT_WORKSPACE_ID,
      slug: 'public-docs',
      visibility: 'public',
      archived_at: null,
      share_token: docsShareToken,
      absent: false,
    });
    docsPage.archived_at = null;
    mocks.fetch.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const q = url.searchParams;
      if (url.pathname.endsWith('/wiki_page_redirects'))
        return Response.json([]);
      if (url.pathname.endsWith('/wiki_pages')) {
        const visible =
          q.get('space_id') === `eq.${docsPage.space_id}` &&
          q.get('path') === `eq.${docsPage.path}` &&
          (q.get('archived_at') !== 'is.null' || docsPage.archived_at === null);
        return Response.json(visible ? [docsPage] : []);
      }
      const eligible =
        !docsSpace.absent &&
        q.get('ws_id') === `eq.${docsSpace.ws_id}` &&
        q.get('slug') === `eq.${docsSpace.slug}` &&
        q.get('visibility') === `eq.${docsSpace.visibility}` &&
        (q.get('share_token') !== 'not.is.null' ||
          docsSpace.share_token !== null) &&
        q.get('archived_at') === 'is.null' &&
        docsSpace.archived_at === null;
      return Response.json(eligible ? [docsSpace] : []);
    });
    mocks.listWikiPages.mockResolvedValue([docsPage]);
  });

  it('serves the published root public-docs space anonymously with no cookies', async () => {
    for (const pathname of [
      PUBLIC_DOCS_BASE_PATH,
      `${PUBLIC_DOCS_BASE_PATH}/${docsPage.path}`,
      `/en${PUBLIC_DOCS_BASE_PATH}/${docsPage.path}`,
      `/vi${PUBLIC_DOCS_BASE_PATH}/${docsPage.path}`,
    ]) {
      const gate = await proxyPublicPageRequest(
        readerRequest(undefined, pathname)
      );
      expect(gate?.status).toBe(200);
      expect(gate?.headers.get('cache-control')).toBe('private, no-store');
      expect(gate?.headers.get('referrer-policy')).toBe(
        'strict-origin-when-cross-origin'
      );
      expect(gate?.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(gate?.headers.get('set-cookie')).toBeNull();
    }

    const view = await PublicDocsWikiReader({
      params: Promise.resolve({
        locale: 'en',
        path: ['platform', 'features', 'account-benefits'],
      }),
    });
    const html = renderToStaticMarkup(view);
    expect(html).toContain('Account Benefits');
    expect(html).toContain(
      `href="${PUBLIC_DOCS_BASE_PATH}/learn/experiments/ai-chat"`
    );
    // Cross-space wikilinks stay blocked and share_token never leaks.
    expect(html).not.toContain('developer-docs');
    expect(html).not.toContain('build/setup');
    expect(html).not.toContain(docsShareToken);
  });

  it('sets no cookie for a request that carries a session cookie', async () => {
    const gate = await proxyPublicPageRequest(
      new NextRequest(`${origin}${PUBLIC_DOCS_BASE_PATH}/${docsPage.path}`, {
        headers: { Cookie: 'sb-project-auth-token=base64-eyJhIjoxfQ' },
      })
    );
    expect(gate?.status).toBe(200);
    expect(gate?.headers.get('set-cookie')).toBeNull();
  });

  it.each(['/wiki/tuturuuu-evil', '/wiki/Tuturuuu', '/fr/wiki/tuturuuu'])(
    'leaves a look-alike path to the other routes (%s)',
    async (pathname) => {
      expect(
        await handlePublicWikiRequest(readerRequest(undefined, pathname))
      ).toBeNull();
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['absent space', { absent: true }],
    ['workspace visibility', { visibility: 'workspace' }],
    ['restricted visibility', { visibility: 'restricted' }],
    ['authenticated visibility', { visibility: 'authenticated' }],
    ['share disabled', { share_token: null }],
    ['archived space', { archived_at: '2026-12-06T00:00:00Z' }],
    ['other root space slug', { slug: 'platform-docs' }],
    ['non-root workspace', { ws_id: otherId }],
  ] as const)(
    'returns 404 and keeps non-public or non-target spaces private (%s)',
    async (_label, change) => {
      Object.assign(docsSpace, change);
      const gate = await proxyPublicPageRequest(
        readerRequest(undefined, `${PUBLIC_DOCS_BASE_PATH}/${docsPage.path}`)
      );
      expect(gate).not.toBeNull();
      if (gate) await expectSame404(gate);
      expect(await resolvePublicDocsSpace()).toBeNull();
      expect(
        mocks.fetch.mock.calls.some(([url]) =>
          String(url).includes('/wiki_pages?')
        )
      ).toBe(false);
    }
  );

  it('rejects invalid, missing, and archived subpages before rendering', async () => {
    for (const bad of ['platform/Invalid', 'platform%2Ffeatures', 'a/%ZZ']) {
      const gate = await proxyPublicPageRequest(
        readerRequest(undefined, `${PUBLIC_DOCS_BASE_PATH}/${bad}`)
      );
      expect(gate).not.toBeNull();
      if (gate) await expectSame404(gate);
    }
    expect(mocks.fetch).not.toHaveBeenCalled();

    const missing = await proxyPublicPageRequest(
      readerRequest(undefined, `${PUBLIC_DOCS_BASE_PATH}/platform/missing`)
    );
    if (!missing) throw new Error('Expected a public docs 404');
    await expectSame404(missing);

    docsPage.archived_at = '2026-12-06T00:00:00Z';
    const archived = await proxyPublicPageRequest(
      readerRequest(undefined, `${PUBLIC_DOCS_BASE_PATH}/${docsPage.path}`)
    );
    if (!archived) throw new Error('Expected an archived page 404');
    await expectSame404(archived);
  });
});

describe('anonymous Lumen Wiki reader', () => {
  const lumen = {
    id: ROOT_LUMEN_SPACE_ID,
    ws_id: ROOT_WORKSPACE_ID,
    slug: 'lumen',
    title: 'Lumen',
    description: '',
    visibility: 'public',
    archived_at: null,
    share_token: createWikiShareToken(ROOT_LUMEN_SPACE_ID),
  };

  it('queries the exact root space and serves each locale without cookies or indexing', async () => {
    mocks.fetch.mockImplementation(async (input) => {
      const query = new URL(String(input)).searchParams;
      expect(query.get('ws_id')).toBe(`eq.${ROOT_WORKSPACE_ID}`);
      expect(query.get('id')).toBe(`eq.${ROOT_LUMEN_SPACE_ID}`);
      expect(query.get('slug')).toBe('eq.lumen');
      return Response.json([lumen]);
    });
    for (const prefix of ['', '/en', '/vi']) {
      const response = await handlePublicWikiRequest(
        readerRequest(undefined, prefix + PUBLIC_LUMEN_BASE_PATH)
      );
      expect(response?.status).toBe(200);
      expect(response?.headers.get('cache-control')).toBe('private, no-store');
      expect(response?.headers.get('x-robots-tag')).toContain('noindex');
      expect(response?.headers.has('set-cookie')).toBe(false);
    }
  });

  it.each([
    { id: otherId },
    { slug: 'renamed' },
    { ws_id: otherId },
    { visibility: 'workspace' },
    { visibility: 'restricted' },
    { archived_at: '2026-12-12T00:00:00+07:00' },
    { share_token: null },
  ])(
    'returns uniform 404 for a different or unpublished space',
    async (change) => {
      mocks.fetch.mockResolvedValue(Response.json([{ ...lumen, ...change }]));
      const response = await handlePublicWikiRequest(
        readerRequest(undefined, PUBLIC_LUMEN_BASE_PATH)
      );
      if (!response) throw new Error('Expected a public Wiki response');
      await expectSame404(response);
    }
  );
});
