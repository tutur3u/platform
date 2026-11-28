import type {
  WikiImport as CoreImport,
  WikiPageDetail as CorePageDetail,
  WikiPagePut as CorePagePut,
  WikiPutResult as CorePutResult,
  WikiSpaceSummary as CoreSpaceSummary,
  WikiSpaceUpdate as CoreSpaceUpdate,
} from '@tuturuuu/wiki-core/source/schemas';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  type WikiImport,
  type WikiPageDetail,
  type WikiPagePut,
  type WikiPutResult,
  type WikiSpaceSummary,
  type WikiSpaceUpdate,
  workspaceWiki,
} from './wiki';

describe('workspaceWiki', () => {
  it('uses a query parameter for page paths and returns Markdown as text', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('# Kịch bản'));
    const wiki = workspaceWiki(
      'my workspace',
      { baseUrl: 'https://tuturuuu.com', fetch: fetcher },
      'share-token'
    );

    await expect(
      wiki.getMarkdown('guide/book', 'huong-dan/kich-ban')
    ).resolves.toBe('# Kịch bản');
    const [input, init] = fetcher.mock.calls[0]!;
    const url = new URL(String(input));
    expect(url.pathname).toBe(
      '/api/v1/workspaces/my%20workspace/wiki/spaces/guide%2Fbook/page'
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      path: 'huong-dan/kich-ban',
      format: 'md',
    });
    expect(new Headers(init?.headers).get('X-Wiki-Share-Token')).toBe(
      'share-token'
    );
    expect(init?.redirect).toBe('error');
    expect(init?.cache).toBe('no-store');
  });

  it('keeps the export continuation cursor in the query string', async () => {
    const payload = {
      files: [{ name: 'guides/intro.md', content: '# Intro' }],
      next_cursor: 'guides/intro',
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(payload));
    const wiki = workspaceWiki('personal', {
      baseUrl: 'https://tuturuuu.com',
      fetch: fetcher,
    });

    await expect(wiki.exportPages('guide', 'guides/start')).resolves.toEqual(
      payload
    );
    expect(
      new URL(String(fetcher.mock.calls[0]?.[0])).searchParams.get('cursor')
    ).toBe('guides/start');
  });

  it('preserves revision conflict results and throws permission errors', async () => {
    const conflict = {
      path: 'overview',
      status: 'conflict',
      page_id: 'page',
      revision: 4,
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(conflict, { status: 409 }))
      .mockResolvedValueOnce(
        Response.json({ message: 'Forbidden' }, { status: 403 })
      );
    const wiki = workspaceWiki('personal', {
      baseUrl: 'https://tuturuuu.com',
      fetch: fetcher,
    });
    const payload = {
      path: 'overview',
      title: 'Overview',
      body: '# Draft',
      base_revision: 3,
    };

    await expect(wiki.putPage('guide', payload)).resolves.toEqual(conflict);
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual(
      payload
    );
    expect(fetcher.mock.calls[0]?.[1]?.method).toBe('PUT');
    await expect(wiki.putPage('guide', payload)).rejects.toMatchObject({
      status: 403,
      message: 'Forbidden',
    });
  });
});

it('keeps the published client wire types compatible with the server schemas', () => {
  expectTypeOf<CorePagePut>().toExtend<WikiPagePut>();
  expectTypeOf<WikiPagePut>().toExtend<CorePagePut>();
  expectTypeOf<CoreImport>().toExtend<WikiImport>();
  expectTypeOf<WikiImport>().toExtend<CoreImport>();
  expectTypeOf<WikiPageDetail>().toExtend<CorePageDetail>();
  expectTypeOf<CorePageDetail>().toExtend<WikiPageDetail>();
  expectTypeOf<WikiPutResult>().toEqualTypeOf<CorePutResult>();
  expectTypeOf<WikiSpaceSummary>().toEqualTypeOf<CoreSpaceSummary>();
  expectTypeOf<WikiSpaceUpdate>().toExtend<CoreSpaceUpdate>();
});
