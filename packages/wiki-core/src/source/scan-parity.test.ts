import GithubSlugger from 'github-slugger';
import { describe, expect, it } from 'vitest';
import { wikiHeadingAnchor } from '../urls';
import {
  extractWikiHeadings,
  extractWikiLinks,
  foldWikiText,
  headingText,
  markdownToPlainText,
  rewriteWikiLinks,
  safeWikiRenderHref,
  slugifyWikiSegment,
  splitWikiFrontmatter,
  wikiCodeFence,
} from './index';
import {
  parseAtxHeading,
  parseCodeFence,
  replaceInlineLinks,
  replaceWikiLinks,
  stripAtxClosingSequence,
  stripBlockMarker,
  stripHtmlTags,
  trimEndChar,
} from './scan';

// Reference regular expressions matching each linear scanner on bounded inputs.
const refHtmlTag = /<[^>]+>/g;
const refInlineImage = /!\[([^\]]*)\]\([^)]*\)/g;
const refInlineLink = /\[([^\]]*)\]\([^)]*\)/g;
const refWikiLink = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g;
const refAtxHeading = /^ {0,3}(#{1,6})[ \t]+(.+)$/;
const refAtxClosing = /[ \t]+#+$/;
const refCodeFence = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const refBlockMarker = /^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/g;
const refTrailingSlash = /\/+$/;
const refTrailingDash = /-+$/g;

function refHeadingText(inline: string): string {
  return inline
    .replace(refInlineImage, '$1')
    .replace(refWikiLink, (_m, t, l) => String(l ?? t).trim())
    .replace(refInlineLink, '$1')
    .replace(refHtmlTag, '')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1')
    .trim();
}

function refWikiCodeFence(line: string, open: string | null): string | null {
  const match = refCodeFence.exec(line.trimEnd());
  const marker = match?.[1];
  if (!marker) return open;
  if (open) return marker.startsWith(open) && !match[2]?.trim() ? null : open;
  if (marker.startsWith('`') && match[2]?.includes('`')) return null;
  return marker;
}

function refExtractWikiHeadings(markdown: string) {
  const slugger = new GithubSlugger();
  const headings: Array<{ depth: number; text: string; id: string }> = [];
  let fenceMarker: string | null = null;
  for (const line of markdown.split('\n')) {
    const next = refWikiCodeFence(line, fenceMarker);
    if (fenceMarker || next) {
      fenceMarker = next;
      continue;
    }
    const match = refAtxHeading.exec(line.trimEnd());
    if (!match?.[1] || !match[2]) continue;
    const text = refHeadingText(match[2].replace(refAtxClosing, ''));
    if (!text) continue;
    headings.push({
      depth: match[1].length,
      text,
      id: wikiHeadingAnchor(slugger.slug(text)),
    });
  }
  return headings;
}

function refMarkdownToPlainText(markdown: string): string {
  const lines: string[] = [];
  const source = markdown.replace(
    /^---\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/,
    ''
  );
  let open: string | null = null;
  for (const raw of source.split('\n')) {
    const next = refWikiCodeFence(raw, open);
    if (next !== open) {
      open = next;
      continue;
    }
    lines.push(
      raw
        .replace(refHtmlTag, ' ')
        .replace(refInlineImage, '$1')
        .replace(refWikiLink, (_m, t, l) => String(l ?? t))
        .replace(refInlineLink, '$1')
        .replace(refBlockMarker, '')
        .replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gi, '')
        .replace(/[*_~`|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    );
  }
  return lines.filter(Boolean).join('\n');
}

function refSlugifyWikiSegment(value: string, fallback = 'page'): string {
  const slug = foldWikiText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(refTrailingDash, '');
  return slug || fallback;
}

const inlineEdgeCases: readonly string[] = [
  '',
  '   ',
  '[[a|b]]',
  '[[a#h]]',
  '[[a#h|b]]',
  '[[a#]]',
  '[[a#|b]]',
  '[[a|b|c]]',
  '[[a|b#c]]',
  '[[a#b#c]]',
  '[[a\\|b]]',
  '[[a\\\\|b]]',
  '[[a#h\\|b]]',
  '[[[a]]]',
  '[[a[[b]]',
  '[[a|[[b]]]',
  '[[a]b]]',
  '[[a|b]c]] [[d]]',
  '[[unclosed',
  '[[a|unclosed',
  '[[]] [[|x]] [[#h]] [[#h|x]] [[a|]]',
  '![[a|b]]',
  '[a[b](c)',
  '![a![b](c)',
  '[[x](u)]',
  '[label](url) ![alt](img.png) [unclosed](url',
  '![alt](a(b)) [text](x)y)',
  '![a]x](y) [a] (b) [](c) ![](d)',
  '<b>bold</b> <span class="x">Hướng dẫn</span> <> <<>a> <a<b>> <unclosed',
  'Hướng dẫn [[Đà Lạt#Phần một|Đi chơi]] và [Đường đi](https://example.com)',
  'NFD H\u01b0\u031b\u01a1\u0301ng d\u00e2\u0303n \u0111\u0110 \u4e2d\u6587 \ud83d\ude80',
  '[[line1\r\nline2|label\r\n2]]',
  '`[[code|span]]` and [[real|link]]',
];

const lineEdgeCases: readonly string[] = [
  '',
  ' ',
  '#',
  '# ',
  '#  ',
  '# \t',
  '## Heading',
  '   ######\tDeep ##',
  '    # Indented code',
  '\t# Tab indented',
  '####### Seven hashes',
  '# Heading # #',
  '# C# ##',
  '# C#',
  '# Heading\r',
  '# Heading\r\n',
  '# Heading\nSecond',
  '# Heading\u2028Sep',
  '# Heading\u2029Para',
  'Title ##',
  'Title \t###',
  'Title##',
  'Title ## ',
  ' #',
  '\t#',
  '```',
  '```ts',
  '   ~~~~md',
  '``````',
  '```~~~',
  '``',
  '~~',
  '    ```ts',
  '\t```ts',
  '```a`b',
  '```ts\r',
  '```ts\u2028',
  '```ts\u2029',
  '## Title',
  '   > quote',
  '- [x] done',
  '- [X]\tdone',
  '- [ ]  todo',
  '- [x]',
  '- [y] nope',
  '12. item',
  '34) [x] checked',
  '0.5 decimal',
  '    - four spaces',
  '\u00a0- nbsp bullet',
  '\u3000* ideographic space',
  '- [x]\nnext line',
  '####### too many',
];

const slugEdgeCases: readonly string[] = [
  '',
  '   ',
  '---',
  'Hướng dẫn Đà Lạt',
  'Đường đi & Kịch bản!',
  'H\u0075\u031b\u01a1\u0301ng d\u00e2\u0303n',
  'A\r\nB\tC',
  '日本語テスト',
  'rocket \ud83d\ude80 launch',
  `${'a'.repeat(99)} b`,
  `${'a'.repeat(100)}b`,
  `${'a'.repeat(98)}--b`,
  '---leading---and---trailing---',
];

const documentEdgeCases: readonly string[] = [
  '',
  '\r\n\r\n',
  '---\r\ntitle: Hướng dẫn\r\n---\r\n# Đầu trang ##\r\nSee [[Đà Lạt#Phần một|Đi]]\r\n',
  '---\n---\n## Empty frontmatter\n',
  '---\n# Unclosed frontmatter\n[[Page|Label]]\n',
  '---\ntitle: Spaces   \n---   \n# After fence\n',
  [
    '# Tiêu đề chính ##',
    'Paragraph with `[[in-code|skip]]` and [[guides:Kịch bản#Phần một|Chạy]].',
    '```md',
    '# Not a heading',
    '[[fenced|skip]]',
    '```',
    '~~~~',
    '```',
    '## Still inside tilde fence',
    '~~~~',
    '## Tiêu đề phụ [link](https://example.com) ![img](a.png) <em>tag</em>',
    '- [x] Task [[a\\|b]]',
    '> [!WARNING]',
    '> Care with [[a#h]]',
  ].join('\n'),
  [
    '# CRLF Heading ##',
    '````ts',
    '```',
    '## Inside longer fence',
    '````',
    '### After CRLF fence',
    '1. [X] Item with [[Target#Anchor|Nhãn]]',
  ].join('\r\n'),
];

describe('linear scanner parity with reference regular expressions', () => {
  it('matches stripHtmlTags, replaceInlineLinks, and replaceWikiLinks across edge inputs', () => {
    const renderWiki = (target: string, label: string | undefined) =>
      `<${target}::${label ?? ''}>`;
    for (const input of inlineEdgeCases) {
      expect(stripHtmlTags(input, '')).toBe(input.replace(refHtmlTag, ''));
      expect(stripHtmlTags(input, ' ')).toBe(input.replace(refHtmlTag, ' '));
      expect(replaceInlineLinks(input, true)).toBe(
        input.replace(refInlineImage, '$1')
      );
      expect(replaceInlineLinks(input, false)).toBe(
        input.replace(refInlineLink, '$1')
      );
      expect(replaceWikiLinks(input, renderWiki)).toBe(
        input.replace(refWikiLink, (_m, target, label) =>
          renderWiki(
            String(target),
            label === undefined ? undefined : String(label)
          )
        )
      );
      expect(headingText(input)).toBe(refHeadingText(input));
    }
  });

  it('matches parseAtxHeading, stripAtxClosingSequence, parseCodeFence, and stripBlockMarker', () => {
    for (const line of lineEdgeCases) {
      const expectedAtx = refAtxHeading.exec(line);
      expect(parseAtxHeading(line)).toEqual(
        expectedAtx?.[1] && expectedAtx[2]
          ? { depth: expectedAtx[1].length, content: expectedAtx[2] }
          : null
      );
      expect(stripAtxClosingSequence(line)).toBe(
        line.replace(refAtxClosing, '')
      );
      const expectedFence = refCodeFence.exec(line);
      expect(parseCodeFence(line)).toEqual(
        expectedFence?.[1]
          ? { marker: expectedFence[1], info: expectedFence[2] ?? '' }
          : null
      );
      for (const open of [null, '```', '````', '~~~']) {
        expect(wikiCodeFence(line, open)).toBe(refWikiCodeFence(line, open));
      }
      expect(stripBlockMarker(line)).toBe(line.replace(refBlockMarker, ''));
    }
  });

  it('matches trimEndChar and slugifyWikiSegment across boundary and Unicode inputs', () => {
    const slashInputs = [
      '',
      '/',
      '///',
      '/a/b///',
      '///a',
      '/en/ws/wiki///',
      'a\r\n///',
    ];
    for (const input of slashInputs) {
      expect(trimEndChar(input, '/')).toBe(input.replace(refTrailingSlash, ''));
    }
    const dashInputs = ['', '-', '---', 'abc---', '---abc', 'a-b---'];
    for (const input of dashInputs) {
      expect(trimEndChar(input, '-')).toBe(input.replace(refTrailingDash, ''));
    }
    for (const input of slugEdgeCases) {
      expect(slugifyWikiSegment(input)).toBe(refSlugifyWikiSegment(input));
      expect(slugifyWikiSegment(input, 'fallback-slug')).toBe(
        refSlugifyWikiSegment(input, 'fallback-slug')
      );
    }
    expect(
      safeWikiRenderHref('/en/ws/wiki/page', ['', '///', '/en/ws/wiki///'])
    ).toBe('/en/ws/wiki/page');
    expect(safeWikiRenderHref('', ['/en/ws/wiki'])).toBeNull();
  });

  it('matches extractWikiHeadings and markdownToPlainText across full documents and CRLF', () => {
    for (const doc of documentEdgeCases) {
      expect(extractWikiHeadings(doc)).toEqual(refExtractWikiHeadings(doc));
      expect(markdownToPlainText(doc)).toBe(refMarkdownToPlainText(doc));
    }
  });

  it('keeps frontmatter, code spans, fences, CRLF, and exact offsets intact in wikilink helpers', () => {
    const raw = [
      '---',
      'title: Hướng dẫn',
      '---',
      'Intro `[[inline|skip]]` and ``[[double|skip]]`` then [[a|b]] and [[a#h]].',
      '```md',
      '[[fenced|skip]]',
      '```',
      'Escaped pipe [[a\\|b]] and nested [[[c]]].',
    ].join('\r\n');

    const { data, body } = splitWikiFrontmatter(raw);
    expect(data).toEqual({ title: 'Hướng dẫn' });

    const extracted = extractWikiLinks(body);
    expect(
      extracted.map(({ path, fragment, label }) => ({ path, fragment, label }))
    ).toEqual([
      { path: 'a', fragment: undefined, label: 'b' },
      { path: 'a', fragment: 'h', label: 'a' },
      { path: 'a', fragment: undefined, label: 'b' },
      { path: 'c', fragment: undefined, label: 'c' },
    ]);
    for (const link of extracted) {
      expect(body.slice(link.index, link.index + link.raw.length)).toBe(
        link.raw
      );
    }

    const rewriteSeen: Array<{ raw: string; index: number }> = [];
    const rewritten = rewriteWikiLinks(body, (target) => {
      rewriteSeen.push({ raw: target.raw, index: target.index });
      return `/wiki/docs/${target.path}${target.fragment ? `#${target.fragment}` : ''}`;
    });
    expect(rewriteSeen).toEqual(
      extracted.map(({ raw: r, index }) => ({ raw: r, index }))
    );
    expect(rewritten).toContain('`[[inline|skip]]`');
    expect(rewritten).toContain('``[[double|skip]]``');
    expect(rewritten).toContain('```md\r\n[[fenced|skip]]\r\n```');
    expect(rewritten).toContain('[b](/wiki/docs/a)');
    expect(rewritten).toContain('[a](/wiki/docs/a#h)');
  });
});
