import { describe, expect, it } from 'vitest';
import {
  buildSiteOverview,
  moveSitePage,
  nextSiteSortOrder,
  type SitePage,
  type SiteSource,
  safeSiteUrl,
  siteEditorUrl,
  sitePageBody,
  sectionUsesMarkdown,
  siteBodyEditable,
  sitePageImages,
  slugifySiteTitle,
} from './site-model';

const entry = (
  id: string,
  collection: string,
  sort: number,
  title = id
): SiteSource['entries'][number] => ({
  id,
  collection_id: collection,
  slug: id,
  title,
  summary: null,
  status: 'draft',
  sort_order: sort,
  updated_at: '2026-12-19T00:00:00Z',
});

const source: SiteSource = {
  binding: {
    canonical_project: {
      display_name: 'Example site',
      metadata: { siteUrl: 'https://example.com/' },
    },
  },
  collections: [
    {
      id: 'c2',
      slug: 'pages',
      title: 'Pages',
      collection_type: 'pages',
      is_enabled: true,
    },
    {
      id: 'c1',
      slug: 'characters',
      title: 'Characters',
      collection_type: 'characters',
      is_enabled: true,
    },
    {
      id: 'c3',
      slug: 'hidden',
      title: 'Hidden',
      collection_type: 'hidden',
      is_enabled: false,
    },
  ],
  entries: [
    entry('b', 'c1', 1),
    entry('a', 'c1', 0),
    entry('c', 'c1', 1, 'Aardvark'),
    entry('p', 'c2', 0),
    entry('h', 'c3', 0),
  ],
  blocks: [
    {
      id: 'k2',
      entry_id: 'a',
      block_type: 'story',
      sort_order: 0,
      content: {},
    },
    {
      id: 'k1',
      entry_id: 'a',
      block_type: 'markdown',
      sort_order: 1,
      content: { markdown: '# Hi' },
    },
    {
      id: 'k3',
      entry_id: 'b',
      block_type: 'markdown',
      sort_order: 0,
      content: { text: 1 },
    },
  ],
  assets: [
    {
      id: 'i1',
      entry_id: 'a',
      asset_type: 'image',
      alt_text: 'One',
      asset_url: 'https://cdn/1',
      preview_url: null,
    },
    {
      id: 'i2',
      entry_id: 'a',
      asset_type: 'image',
      alt_text: null,
      asset_url: null,
      preview_url: 'https://cdn/2p',
    },
    {
      id: 'i3',
      entry_id: 'a',
      asset_type: 'audio',
      alt_text: null,
      asset_url: 'https://cdn/3',
      preview_url: null,
    },
    {
      id: 'i4',
      entry_id: 'b',
      asset_type: 'image',
      alt_text: null,
      asset_url: 'https://cdn/4',
      preview_url: null,
    },
    {
      id: 'i5',
      entry_id: 'a',
      asset_type: 'image',
      alt_text: null,
      asset_url: null,
      preview_url: null,
    },
  ],
};

describe('buildSiteOverview', () => {
  it('lists enabled sections by title with pages in navigation order', () => {
    const site = buildSiteOverview(source);
    expect(site.name).toBe('Example site');
    expect(site.siteUrl).toBe('https://example.com/');
    expect(site.sections.map((section) => section.id)).toEqual(['c1', 'c2']);
    expect(site.sections[0]?.pages.map((page) => page.id)).toEqual([
      'a',
      'c',
      'b',
    ]);
  });

  it('survives a project without metadata', () => {
    const site = buildSiteOverview({
      ...source,
      binding: { canonical_project: null },
    });
    expect(site.name).toBe('');
    expect(site.siteUrl).toBeNull();
  });
});

describe('site links', () => {
  it('accepts only plain https URLs', () => {
    expect(safeSiteUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeSiteUrl('http://example.com')).toBeNull();
    expect(safeSiteUrl('javascript:alert(1)')).toBeNull();
    expect(safeSiteUrl('https://user:pw@example.com')).toBeNull();
    expect(safeSiteUrl(42)).toBeNull();
  });

  it('fills the site editor template with encoded values', () => {
    expect(
      siteEditorUrl(
        { editorUrl: 'https://example.com/admin/{entryId}?s={slug}' },
        { id: 'a/b', slug: 'x y' },
        'lore'
      )
    ).toBe('https://example.com/admin/a%2Fb?s=x%20y');
    expect(siteEditorUrl({}, { id: 'a', slug: 'b' }, 'lore')).toBeNull();
    expect(
      siteEditorUrl(
        { editorUrl: '{entryId}' },
        { id: 'javascript:x', slug: '' },
        'lore'
      )
    ).toBeNull();
  });

  it('picks a per-collection template and fills the collection', () => {
    const metadata = {
      editorUrl: {
        '*': 'https://example.com/admin/{collection}/{entryId}',
        'banner-slides': 'https://example.com/admin/slides/{entryId}',
      },
    };
    const page = { id: 'e1', slug: 's' };
    expect(siteEditorUrl(metadata, page, 'lore')).toBe(
      'https://example.com/admin/lore/e1'
    );
    expect(siteEditorUrl(metadata, page, 'banner-slides')).toBe(
      'https://example.com/admin/slides/e1'
    );
    expect(
      siteEditorUrl(
        { editorUrl: { lore: 'https://x.example/{entryId}' } },
        page,
        'comics'
      )
    ).toBeNull();
  });
});

describe('sitePageBody', () => {
  it('edits the first Markdown block and counts the blocks it keeps', () => {
    expect(sitePageBody(source.blocks, 'a')).toEqual({
      blockId: 'k1',
      markdown: '# Hi',
      otherBlocks: 1,
    });
  });

  it('treats a page without a Markdown body as empty and keeps its blocks', () => {
    expect(sitePageBody(source.blocks, 'b')).toEqual({
      blockId: null,
      markdown: '',
      otherBlocks: 1,
    });
    expect(sitePageBody(source.blocks, 'none').otherBlocks).toBe(0);
  });
});

describe('sitePageImages', () => {
  it('lists the page images with a usable URL and marks the cover', () => {
    const images = sitePageImages(
      {
        ...source,
        entries: [
          {
            ...entry('a', 'c1', 0),
            profile_data: { studioMedia: { cover: 'i2' } },
          },
        ],
      },
      'a'
    );
    expect(images).toEqual([
      { id: 'i1', alt: 'One', url: 'https://cdn/1', isCover: false },
      { id: 'i2', alt: '', url: 'https://cdn/2p', isCover: true },
    ]);
  });
});

describe('slugifySiteTitle', () => {
  it('builds lowercase hyphenated slugs, including Vietnamese titles', () => {
    expect(slugifySiteTitle('  Hello, World!  ')).toBe('hello-world');
    expect(slugifySiteTitle('Đền thờ Kyrian')).toBe('den-tho-kyrian');
    expect(slugifySiteTitle('!!!')).toBe('');
    expect(slugifySiteTitle(`${'a'.repeat(119)} b`)).toBe('a'.repeat(119));
  });
});

describe('moveSitePage', () => {
  const pages: SitePage[] = ['a', 'b', 'c'].map((id, index) => ({
    id,
    sectionId: 's',
    title: id,
    slug: id,
    summary: '',
    status: 'draft',
    sortOrder: index * 10,
    updatedAt: '',
  }));

  it('swaps neighbours and renumbers densely', () => {
    expect(moveSitePage(pages, 'c', 'up')).toEqual([
      { id: 'c', sortOrder: 1 },
      { id: 'b', sortOrder: 2 },
    ]);
    expect(moveSitePage(pages, 'a', 'down')).toEqual([
      { id: 'b', sortOrder: 0 },
      { id: 'a', sortOrder: 1 },
      { id: 'c', sortOrder: 2 },
    ]);
  });

  it('writes nothing at the edges or for an unknown page', () => {
    expect(moveSitePage(pages, 'a', 'up')).toEqual([]);
    expect(moveSitePage(pages, 'c', 'down')).toEqual([]);
    expect(moveSitePage(pages, 'zzz', 'down')).toEqual([]);
  });

  it('places new pages after the last one', () => {
    expect(nextSiteSortOrder(pages)).toBe(21);
    expect(nextSiteSortOrder([])).toBe(0);
  });
});

describe('sectionUsesMarkdown', () => {
  it("treats a section with only structured blocks as the site editor's", () => {
    expect(
      sectionUsesMarkdown(
        {
          entries: [entry('x', 's', 0)],
          blocks: [
            {
              id: 'b',
              entry_id: 'x',
              block_type: 'paragraph',
              sort_order: 0,
              content: {},
            },
          ],
        },
        's'
      )
    ).toBe(false);
  });

  it('uses Markdown when any page has a Markdown block or no page has blocks', () => {
    expect(sectionUsesMarkdown(source, 'c1')).toBe(true);
    expect(sectionUsesMarkdown(source, 'c2')).toBe(true);
    expect(sectionUsesMarkdown({ entries: [], blocks: [] }, 'none')).toBe(true);
  });
});

describe('siteBodyEditable', () => {
  const mixed = {
    entries: [entry('md', 's', 0), entry('rich', 's', 1), entry('new', 's', 2)],
    blocks: [
      {
        id: 'b1',
        entry_id: 'md',
        block_type: 'markdown',
        sort_order: 0,
        content: {},
      },
      {
        id: 'b2',
        entry_id: 'rich',
        block_type: 'paragraph',
        sort_order: 0,
        content: {},
      },
    ],
  };

  it('edits a page that already has a Markdown block', () => {
    expect(
      siteBodyEditable(mixed, 's', { blockId: 'b1', otherBlocks: 0 })
    ).toBe(true);
  });

  it('keeps a structured page out of Markdown in a mixed section', () => {
    expect(
      siteBodyEditable(mixed, 's', { blockId: null, otherBlocks: 1 })
    ).toBe(false);
  });

  it('lets an empty page follow its section', () => {
    expect(
      siteBodyEditable(mixed, 's', { blockId: null, otherBlocks: 0 })
    ).toBe(true);
    expect(
      siteBodyEditable(
        { entries: mixed.entries, blocks: [mixed.blocks[1]!] },
        's',
        {
          blockId: null,
          otherBlocks: 0,
        }
      )
    ).toBe(false);
  });
});
