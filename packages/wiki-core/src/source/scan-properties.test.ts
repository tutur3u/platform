import { describe, expect, it } from 'vitest';
import {
  extractWikiHeadings,
  extractWikiLinks,
  foldWikiText,
  headingText,
  markdownToPlainText,
  parseWikiMarkdownFile,
  rewriteWikiLinks,
  safeWikiRenderHref,
  slugifyWikiSegment,
  splitWikiFrontmatter,
  stringifyWikiMarkdownFile,
  wikiCodeFence,
  wikiExcerpt,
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

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const delimiterTokens = [
  '[[',
  ']]',
  '[',
  ']',
  '![',
  '(',
  ')',
  '|',
  '#',
  '<',
  '>',
  '<>',
  '```',
  '~~~',
  '`',
  '\\',
  '-',
  '*',
  '+',
  '/',
  '.',
  ' ',
  '\t',
  '\r\n',
  '\n',
  '\u2028',
  '[x]',
  '[ ]',
  'a',
  '0',
  'đ',
  'Hướng',
  'Đà',
  '🚀',
] as const;

function randomString(
  next: () => number,
  tokens: readonly string[],
  maxTokens: number
): string {
  const length = Math.floor(next() * (maxTokens + 1));
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += tokens[Math.floor(next() * tokens.length)]!;
  }
  return out;
}

const refHtmlTag = /<[^>]+>/g;
const refInlineImage = /!\[([^\]]*)\]\([^)]*\)/g;
const refInlineLink = /\[([^\]]*)\]\([^)]*\)/g;
const refWikiLink = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g;
const refAtxHeading = /^ {0,3}(#{1,6})[ \t]+(.+)$/;
const refAtxClosing = /[ \t]+#+$/;
const refCodeFence = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const refBlockMarker = /^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/g;

describe('seeded property checks for wiki-core scanners', () => {
  it('matches reference regexes across 250 seeded bounded inputs without throwing', () => {
    const next = mulberry32(0x5733_2026);
    const render = (target: string, label: string | undefined) =>
      `{${target}|${label ?? ''}}`;

    for (let i = 0; i < 250; i += 1) {
      const value = randomString(next, delimiterTokens, 24);

      expect(trimEndChar(value, '/')).toBe(value.replace(/\/+$/, ''));
      expect(trimEndChar(value, '-')).toBe(value.replace(/-+$/g, ''));
      expect(stripHtmlTags(value, '')).toBe(value.replace(refHtmlTag, ''));
      expect(stripHtmlTags(value, ' ')).toBe(value.replace(refHtmlTag, ' '));
      expect(replaceInlineLinks(value, true)).toBe(
        value.replace(refInlineImage, '$1')
      );
      expect(replaceInlineLinks(value, false)).toBe(
        value.replace(refInlineLink, '$1')
      );
      expect(replaceWikiLinks(value, render)).toBe(
        value.replace(refWikiLink, (_m, t, l) =>
          render(String(t), l === undefined ? undefined : String(l))
        )
      );

      const expectedAtx = refAtxHeading.exec(value);
      expect(parseAtxHeading(value)).toEqual(
        expectedAtx?.[1] && expectedAtx[2]
          ? { depth: expectedAtx[1].length, content: expectedAtx[2] }
          : null
      );
      expect(stripAtxClosingSequence(value)).toBe(
        value.replace(refAtxClosing, '')
      );

      const expectedFence = refCodeFence.exec(value);
      expect(parseCodeFence(value)).toEqual(
        expectedFence?.[1]
          ? { marker: expectedFence[1], info: expectedFence[2] ?? '' }
          : null
      );
      expect(stripBlockMarker(value)).toBe(value.replace(refBlockMarker, ''));

      const refSlug =
        foldWikiText(value)
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 100)
          .replace(/-+$/g, '') || 'page';
      expect(slugifyWikiSegment(value)).toBe(refSlug);
    }
  });

  it('preserves offset bounds, slice containment, and postconditions across 150 seeded documents', () => {
    const next = mulberry32(0x1337_cafe);
    const lineAtoms = [
      '# ',
      '## ',
      '### ',
      '```md',
      '```',
      '~~~~',
      '- [x] ',
      '> ',
      '[[alpha]]',
      '[[guides:Hướng dẫn#Phần 1|Nhãn]]',
      '`[[in-code]]`',
      '[link](https://example.com)',
      '![img](a.png)',
      '<b>html</b>',
      'plain text ',
      '##',
      '[[broken|',
      '<unclosed',
    ] as const;

    for (let i = 0; i < 150; i += 1) {
      const lineCount = 1 + Math.floor(next() * 10);
      const newline = next() < 0.5 ? '\n' : '\r\n';
      const lines: string[] = [];
      for (let l = 0; l < lineCount; l += 1) {
        lines.push(randomString(next, lineAtoms, 5));
      }
      const doc = lines.join(newline);

      const links = extractWikiLinks(doc);
      for (const link of links) {
        expect(link.index).toBeGreaterThanOrEqual(0);
        expect(link.index + link.raw.length).toBeLessThanOrEqual(doc.length);
        expect(doc.slice(link.index, link.index + link.raw.length)).toBe(
          link.raw
        );
      }

      const rewrittenOffsets: Array<{ raw: string; index: number }> = [];
      const rewritten = rewriteWikiLinks(doc, (target) => {
        rewrittenOffsets.push({ raw: target.raw, index: target.index });
        expect(target.index).toBeGreaterThanOrEqual(0);
        expect(target.index + target.raw.length).toBeLessThanOrEqual(
          doc.length
        );
        expect(doc.slice(target.index, target.index + target.raw.length)).toBe(
          target.raw
        );
        return `/wiki/space/${target.path}`;
      });
      expect(rewrittenOffsets).toEqual(
        links.map(({ raw, index }) => ({ raw, index }))
      );
      if (links.length === 0) {
        expect(rewritten).toBe(doc);
      }

      const headings = extractWikiHeadings(doc);
      const seenIds = new Set<string>();
      for (const heading of headings) {
        expect(heading.depth).toBeGreaterThanOrEqual(1);
        expect(heading.depth).toBeLessThanOrEqual(6);
        expect(heading.text.length).toBeGreaterThan(0);
        expect(heading.id.startsWith('wiki-heading-')).toBe(true);
        expect(seenIds.has(heading.id)).toBe(false);
        seenIds.add(heading.id);
      }

      for (const line of lines) {
        const atx = parseAtxHeading(line);
        if (atx) {
          expect(atx.depth).toBeGreaterThanOrEqual(1);
          expect(atx.depth).toBeLessThanOrEqual(6);
          expect(atx.content.length).toBeGreaterThanOrEqual(1);
          expect(atx.content.length).toBeLessThan(line.length);
          expect(line.endsWith(atx.content)).toBe(true);
        }
        const fence = parseCodeFence(line);
        if (fence) {
          expect(fence.marker.length).toBeGreaterThanOrEqual(3);
          expect(fence.marker.length + fence.info.length).toBeLessThanOrEqual(
            line.length
          );
          expect(line.endsWith(fence.marker + fence.info)).toBe(true);
        }
        const strippedClosing = stripAtxClosingSequence(line);
        expect(strippedClosing.length).toBeLessThanOrEqual(line.length);
        expect(line.startsWith(strippedClosing)).toBe(true);

        const strippedBlock = stripBlockMarker(line);
        expect(strippedBlock.length).toBeLessThanOrEqual(line.length);
        expect(line.endsWith(strippedBlock)).toBe(true);

        const trimmed = trimEndChar(line, '#');
        expect(trimmed.length).toBeLessThanOrEqual(line.length);
        expect(line.startsWith(trimmed)).toBe(true);
        expect(trimmed.endsWith('#')).toBe(false);
        expect(trimEndChar(trimmed, '#')).toBe(trimmed);

        expect(() => wikiCodeFence(line, null)).not.toThrow();
        expect(() => headingText(line)).not.toThrow();
      }

      const strippedEmpty = stripHtmlTags(doc, '');
      expect(stripHtmlTags(strippedEmpty, '')).toBe(strippedEmpty);
      expect(strippedEmpty).not.toMatch(/<[^<>]+>/);
      const strippedSpace = stripHtmlTags(doc, ' ');
      expect(stripHtmlTags(strippedSpace, ' ')).toBe(strippedSpace);

      const slug = slugifyWikiSegment(doc);
      expect(slug.length).toBeGreaterThanOrEqual(1);
      expect(slug.length).toBeLessThanOrEqual(100);
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(slugifyWikiSegment(slug)).toBe(slug);

      expect(() => markdownToPlainText(doc)).not.toThrow();
      expect(() => splitWikiFrontmatter(doc)).not.toThrow();
      expect(() => safeWikiRenderHref(doc, ['/en/ws/wiki'])).not.toThrow();

      for (const max of [0, 1, 12, 80]) {
        const excerpt = wikiExcerpt(doc, max);
        expect(excerpt.length).toBeLessThanOrEqual(max);
      }
    }
  });

  it('round-trips seeded Markdown files with frontmatter, CRLF, and Unicode bodies', () => {
    const next = mulberry32(0x9e37_79b9);
    const segments = ['guides', 'runbook', 'huong-dan', 'api', 'v2'] as const;
    const titles = [
      'Hướng dẫn sử dụng',
      'Đà Lạt 2026',
      'API & Webhooks',
      'Code `[[sample]]` notes',
    ] as const;
    const bodySnippets = [
      '# Section\r\nSee [[guides/runbook|Runbook]]',
      '```ts\r\nconst x = "[[not-a-link]]";\r\n```\r\n## Phần hai ##',
      '  leading indent\n\n- [x] Done with <b>HTML</b>',
      '',
    ] as const;

    for (let i = 0; i < 40; i += 1) {
      const depth = 1 + Math.floor(next() * 3);
      const pathParts: string[] = [];
      for (let d = 0; d < depth; d += 1) {
        pathParts.push(segments[Math.floor(next() * segments.length)]!);
      }
      const page = {
        path: pathParts.join('/'),
        title: titles[Math.floor(next() * titles.length)]!,
        body: bodySnippets[Math.floor(next() * bodySnippets.length)]!,
        position: Math.floor(next() * 100) - 50,
        icon: next() < 0.5 ? 'book' : undefined,
      };
      const serialized = stringifyWikiMarkdownFile(page);
      const parsed = parseWikiMarkdownFile(serialized);
      expect(parsed.path).toBe(page.path);
      expect(parsed.title).toBe(page.title);
      expect(parsed.body).toBe(page.body);
      expect(parsed.position).toBe(page.position);
      if (page.icon !== undefined) expect(parsed.icon).toBe(page.icon);
    }
  });
});
