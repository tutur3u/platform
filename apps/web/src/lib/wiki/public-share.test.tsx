// @vitest-environment node
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicWikiReader } from '../../app/[locale]/(marketing)/wiki/_components/public-wiki-reader';
import { POST } from '../../app/api/v1/wiki/share/exchange/route';
import {
  authorizePublicWikiReader,
  publicWikiNotFound,
  WIKI_READER_COOKIE,
} from './public-share';
import { proxyPublicPageRequest } from '../public-page-proxy';
import { createWikiShareToken } from './share-token';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  cookies: vi.fn(),
  getWikiPage: vi.fn(),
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
vi.mock('./pages', () => ({
  getWikiPage: mocks.getWikiPage,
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
      },
    },
  }),
  getTranslations: async () => () => 'Pages',
}));

const id = '4f9e8d7c-6811-4231-a7cd-22faefa18756';
const otherId = '34f9ed9a-b4c1-43b4-ad34-42439ed999dc';
const token = createWikiShareToken(id);
const base = `/en/wiki/p/${id}`;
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
  id: 'page-1',
  path: 'guides/setup',
  title: 'Protected page title',
  body_md: '## Setup\n\nFollow [[guides/next|Next step]].',
  position: 1,
  icon: null,
};

const origin = 'https://tuturuuu.com';
const exchangeUrl = `${origin}/api/v1/wiki/share/exchange`;

function exchange(candidate = token, from = origin, type = 'application/json') {
  return POST(
    new NextRequest(exchangeUrl, {
      method: 'POST',
      headers: {
        Origin: from,
        'Content-Type': type,
        'Sec-Fetch-Site': 'same-origin',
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
  mocks.fetch.mockImplementation(async (input) => {
    const url = new URL(String(input));
    const q = url.searchParams;
    const eligible =
      q.get('id') === `eq.${space.id}` &&
      q.get('visibility') === `eq.${space.visibility}` &&
      q.get('archived_at') === 'is.null' &&
      space.archived_at === null;
    return Response.json(eligible ? [space] : []);
  });
  mocks.getWikiPage.mockResolvedValue({ page });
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
  });

  it('returns an empty 404 for missing spaces and incorrect tokens', async () => {
    await expectSame404(await exchange(createWikiShareToken(otherId)));
    await expectSame404(await exchange(createWikiShareToken(id)));
    await expectSame404(await exchange('malformed'));
    expect(mocks.getWikiPage).not.toHaveBeenCalled();
    expect(mocks.listWikiPages).not.toHaveBeenCalled();
  });

  it('rejects cross-origin and non-JSON posts before accessing the database', async () => {
    expect((await exchange(token, 'https://other.example')).status).toBe(403);
    expect((await exchange(token, 'null')).status).toBe(403);
    expect((await exchange(token, origin, 'text/plain')).status).toBe(415);
    expect(mocks.fetch).not.toHaveBeenCalled();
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
      expect(mocks.getWikiPage).not.toHaveBeenCalled();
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
