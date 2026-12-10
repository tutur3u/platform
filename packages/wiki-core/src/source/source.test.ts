import { describe, expect, it } from 'vitest';
import {
  buildWikiTree,
  canMoveWikiPage,
  diffWikiLines,
  extractWikiHeadings,
  extractWikiLinks,
  flattenWikiTree,
  foldWikiQuery,
  type HastNode,
  markdownToPlainText,
  parseWikiMarkdownFile,
  rebaseWikiPath,
  rehypeWikiCallouts,
  rehypeWikiHeadingIds,
  resolveWikiSpaceAccess,
  safeWikiRenderHref,
  stringifyWikiMarkdownFile,
  summarizeWikiDiff,
  wikiBreadcrumbs,
  wikiEmbedFor,
  wikiExcerpt,
  wikiLinkIndex,
  wikiSearchColumns,
  wikiTableOfContents,
} from './index';

describe('Wiki text and Markdown files', () => {
  it('folds Vietnamese prose and queries alike and bounds the excerpt', () => {
    const body = '**Kịch bản** [đầy đủ](https://example.com)';
    expect(wikiSearchColumns('Hướng dẫn', body)).toEqual({
      search_title: 'huong dan',
      search_body: 'kich ban day du',
    });
    expect(foldWikiQuery('  KỊCH   BẢN  ')).toBe('kich ban');
    expect(wikiExcerpt(body, 8)).toHaveLength(8);
    expect(markdownToPlainText('---\nKịch bản')).toBe('---\nKịch bản');
  });

  it('uses the directory page for index.md and preserves exact Markdown on export', () => {
    const body = '    indent\r\n\r\n## A heading';
    const page = {
      path: 'manual/runbook',
      title: 'Kịch bản',
      body,
      position: 12,
      revision: 7,
      page_id: '11111111-1111-4111-8111-111111111111',
      icon: 'book',
    };
    expect(
      parseWikiMarkdownFile(stringifyWikiMarkdownFile(page))
    ).toMatchObject(page);
    const longPathPage = { ...page, path: `manual/${'a'.repeat(120)}` };
    expect(
      parseWikiMarkdownFile(stringifyWikiMarkdownFile(longPathPage))
    ).toMatchObject(longPathPage);
    expect(
      parseWikiMarkdownFile('# Runbook', {
        directory: 'Manual/Operations',
        fileName: 'index.md',
      })
    ).toMatchObject({ path: 'manual/operations', title: 'Runbook' });
    expect(
      parseWikiMarkdownFile('---\n---\n# Title', { fileName: 'file.md' })
    ).toMatchObject({
      title: 'Title',
      body: '# Title',
    });
  });
});

describe('Wiki links and headings', () => {
  it('indexes links outside code and keeps localized fragment anchors', () => {
    const body = [
      'See [[guides:Kịch bản#Phần một|Chạy]] and [[Kịch bản]].',
      '`[[inline]]`',
      '````md',
      '```',
      '[[fenced]]',
      '````',
      '[[Kịch bản]]',
    ].join('\n');
    expect(
      extractWikiLinks(body).map(({ path, fragment, label, index }) => ({
        path,
        fragment,
        label,
        index: body[index],
      }))
    ).toEqual([
      { path: 'kich-ban', fragment: 'phần-một', label: 'Chạy', index: '[' },
      { path: 'kich-ban', fragment: undefined, label: 'Kịch bản', index: '[' },
      { path: 'kich-ban', fragment: undefined, label: 'Kịch bản', index: '[' },
    ]);
    expect(wikiLinkIndex(body, 'staff')).toEqual([
      { space: 'guides', path: 'kich-ban' },
      { space: 'staff', path: 'kich-ban' },
    ]);
  });

  it('ignores headings in longer fenced blocks and matches renderer ids', () => {
    const body = [
      '# Top',
      '## Phần một ##',
      '````',
      '```',
      '## Ignored',
      '````',
      '## Phần một',
    ].join('\n');
    const toc = wikiTableOfContents(body);
    expect(toc.map(({ id }) => id)).toEqual([
      'wiki-heading-phần-một',
      'wiki-heading-phần-một-1',
    ]);
    const tree: HastNode = {
      type: 'root',
      children: extractWikiHeadings(body).map(({ depth, text }) => ({
        type: 'element',
        tagName: `h${depth}`,
        children: [{ type: 'text', value: text }],
      })),
    };
    rehypeWikiHeadingIds()(tree);
    expect(tree.children?.slice(1).map((node) => node.properties?.id)).toEqual(
      toc.map((entry) => entry.id)
    );
  });

  it('admits canonical links and rejects unsafe hrefs within an internal prefix', () => {
    const prefix = '/en/internal/wiki';
    for (const href of [
      'javascript:alert(1)',
      'data:text/html,example',
      '//evil.test/foo',
      'https:\\evil.test',
      `${prefix}/../private`,
      `${prefix}/%2E%2e/private`,
      `${prefix}evil/path`,
      `${prefix}/%2F%2Fevil.test`,
    ])
      expect(safeWikiRenderHref(href, [prefix])).toBeNull();
    for (const href of [
      'https://example.com/docs',
      'mailto:hello@example.com',
      '#phần-một',
      '/wiki/guides/kich-ban',
      `${prefix}/guides/kich-ban?view=tree#phần-một`,
    ])
      expect(safeWikiRenderHref(href, [prefix])).toBe(href);
  });
});

describe('Wiki HAST, access, trees and history', () => {
  it('converts GitHub callouts and only embeds supported HTTPS video URLs', () => {
    const node: HastNode = {
      type: 'element',
      tagName: 'blockquote',
      children: [
        {
          type: 'element',
          tagName: 'p',
          children: [
            { type: 'text', value: '[!WARNING]' },
            { type: 'element', tagName: 'br' },
            { type: 'text', value: 'Careful' },
          ],
        },
      ],
    };
    rehypeWikiCallouts()(node);
    expect(node.properties?.dataCallout).toBe('warning');
    expect(node.children?.[0]?.children).toEqual([
      { type: 'text', value: 'Careful' },
    ]);
    expect(wikiEmbedFor('https://youtu.be/dQw4w9WgXcQ')).toEqual({
      kind: 'youtube',
      id: 'dQw4w9WgXcQ',
    });
    expect(wikiEmbedFor('http://example.com/movie.mp4')).toBeNull();
  });

  it('grants restricted roles only to signed-in viewers and managers', () => {
    const viewer = {
      authenticated: true,
      workspaceMember: true,
      canManageDocuments: false,
      spaceRole: null,
    };
    expect(resolveWikiSpaceAccess('restricted', viewer)).toEqual({
      canRead: false,
      canEdit: false,
      canManage: false,
    });
    expect(
      resolveWikiSpaceAccess('restricted', { ...viewer, spaceRole: 'editor' })
    ).toEqual({
      canRead: true,
      canEdit: true,
      canManage: false,
    });
    expect(
      resolveWikiSpaceAccess('restricted', {
        ...viewer,
        canManageDocuments: true,
      }).canManage
    ).toBe(true);
    expect(
      resolveWikiSpaceAccess('restricted', {
        ...viewer,
        authenticated: false,
        canManageDocuments: true,
        spaceRole: 'admin',
      }).canRead
    ).toBe(false);
    expect(
      resolveWikiSpaceAccess('public', {
        ...viewer,
        authenticated: false,
        viaShareToken: true,
      }).canRead
    ).toBe(true);
  });

  it('orders a page tree with orphaned entries and prevents cyclic moves', () => {
    const rows = [
      { id: 'b', path: 'handbook/intro', title: 'Intro', position: 0 },
      { id: 'a', path: 'handbook', title: 'Handbook', position: -1 },
      { id: 'c', path: 'absent/faq', title: 'FAQ', position: 0 },
    ];
    const tree = buildWikiTree(rows);
    expect(tree.map(({ id }) => id)).toEqual(['a', 'c']);
    expect(flattenWikiTree(tree).map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(wikiBreadcrumbs(rows, 'handbook/intro').map(({ id }) => id)).toEqual(
      ['a', 'b']
    );
    expect(canMoveWikiPage('handbook', 'handbook/sub')).toBe(false);
    expect(rebaseWikiPath('handbook/intro', 'handbook', 'new')).toBe(
      'new/intro'
    );
  });

  it('returns line-numbered additions and deletions with unchanged context', () => {
    const lines = diffWikiLines('head\nold\nfoot', 'head\nnew\nfoot');
    expect(lines).toContainEqual({
      kind: 'same',
      text: 'foot',
      before: 3,
      after: 3,
    });
    expect(lines).toContainEqual({ kind: 'added', text: 'new', after: 2 });
    expect(lines).toContainEqual({ kind: 'removed', text: 'old', before: 2 });
    expect(summarizeWikiDiff(lines)).toEqual({ added: 1, removed: 1 });
  });
});

describe('rehypeWikiIsolateUserContent', () => {
  it('prefixes ids, rewrites in-page links and drops picture sources', async () => {
    const { rehypeWikiIsolateUserContent } = await import('./hast');
    const tree = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'div',
          properties: { id: 'fn-1' },
          children: [],
        },
        {
          type: 'element',
          tagName: 'a',
          properties: { href: '#fn-1' },
          children: [],
        },
        {
          type: 'element',
          tagName: 'a',
          properties: { href: '#wiki-heading-a' },
          children: [],
        },
        {
          type: 'element',
          tagName: 'picture',
          properties: {},
          children: [
            {
              type: 'element',
              tagName: 'source',
              properties: { srcSet: 'x' },
              children: [],
            },
            {
              type: 'element',
              tagName: 'img',
              properties: { src: 'y', srcSet: 'z' },
              children: [],
            },
          ],
        },
      ],
    };
    rehypeWikiIsolateUserContent()(tree);
    const [div, link, heading, img] = tree.children as Array<{
      tagName: string;
      properties: Record<string, unknown>;
    }>;
    expect(div?.properties.id).toBe('user-content-fn-1');
    expect(link?.properties.href).toBe('#user-content-fn-1');
    expect(heading?.properties.href).toBe('#wiki-heading-a');
    expect(img?.tagName).toBe('img');
    expect(img?.properties.srcSet).toBeUndefined();
    expect(tree.children).toHaveLength(4);
  });
});
