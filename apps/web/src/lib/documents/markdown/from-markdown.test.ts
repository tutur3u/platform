import { describe, expect, it } from 'vitest';
import { markdownTitle, markdownToDocument } from './from-markdown';
import { documentToMarkdown } from './to-markdown';
import type { DocNode } from './types';

function collect(node: DocNode, out: DocNode[] = []): DocNode[] {
  out.push(node);
  for (const child of node.content ?? []) collect(child, out);
  return out;
}

const allText = (doc: DocNode) =>
  collect(doc)
    .map((node) => node.text ?? '')
    .join('|');

describe('markdownToDocument', () => {
  it('returns a document with an empty paragraph for empty input', () => {
    expect(markdownToDocument('')).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    });
  });

  it('parses headings and inline marks', () => {
    const doc = markdownToDocument(
      '# Title\n\n**bold** *it* ~~del~~ `code` [link](https://a.test "T")'
    );
    expect(doc.content?.[0]).toEqual({
      type: 'heading',
      attrs: { level: 1 },
      content: [{ type: 'text', text: 'Title' }],
    });
    expect(doc.content?.[1]?.content).toEqual([
      { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' ' },
      { type: 'text', text: 'it', marks: [{ type: 'italic' }] },
      { type: 'text', text: ' ' },
      { type: 'text', text: 'del', marks: [{ type: 'strike' }] },
      { type: 'text', text: ' ' },
      { type: 'text', text: 'code', marks: [{ type: 'code' }] },
      { type: 'text', text: ' ' },
      {
        type: 'text',
        text: 'link',
        marks: [
          { type: 'link', attrs: { href: 'https://a.test', title: 'T' } },
        ],
      },
    ]);
    expect(markdownTitle(doc)).toBe('Title');
  });

  it('parses task, ordered and nested lists into editor list nodes', () => {
    const doc = markdownToDocument(
      '- [x] done\n- [ ] todo\n\n3. c\n   - nested\n'
    );
    expect(doc.content?.[0]).toMatchObject({
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { checked: true } },
        { type: 'taskItem', attrs: { checked: false } },
      ],
    });
    expect(doc.content?.[1]).toMatchObject({
      type: 'orderedList',
      attrs: { start: 3 },
      content: [
        {
          type: 'listItem',
          content: [{ type: 'paragraph' }, { type: 'bulletList' }],
        },
      ],
    });
  });

  it('parses fenced code with language, tables and block images', () => {
    const doc = markdownToDocument(
      '```ts\nconst a = 1;\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n![Alt](https://a.test/i.png)'
    );
    expect(doc.content?.[0]).toEqual({
      type: 'codeBlock',
      attrs: { language: 'ts' },
      content: [{ type: 'text', text: 'const a = 1;' }],
    });
    expect(doc.content?.[1]).toMatchObject({
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [{ type: 'tableHeader' }, { type: 'tableHeader' }],
        },
        {
          type: 'tableRow',
          content: [{ type: 'tableCell' }, { type: 'tableCell' }],
        },
      ],
    });
    expect(doc.content?.[2]).toEqual({
      type: 'imageResize',
      attrs: { src: 'https://a.test/i.png', alt: 'Alt', title: null },
    });
  });

  it('resolves reference links and blockquotes', () => {
    const doc = markdownToDocument(
      '> see [docs][d]\n\n[d]: https://a.test/docs'
    );
    expect(doc.content?.[0]).toMatchObject({
      type: 'blockquote',
      content: [{ type: 'paragraph' }],
    });
    const link = collect(doc).find((node) => node.marks?.length);
    expect(link?.marks?.[0]).toEqual({
      type: 'link',
      attrs: { href: 'https://a.test/docs' },
    });
  });

  describe('sanitization', () => {
    it('drops executable HTML blocks entirely', () => {
      const doc = markdownToDocument(
        'before\n\n<script>alert(1)</script>\n\n<style>body{}</style>\n\n<iframe src="https://evil.test"></iframe>\n\nafter'
      );
      expect(allText(doc)).not.toMatch(/alert|body\{|iframe|evil/);
      expect(doc.content?.map((node) => node.content?.[0]?.text)).toEqual([
        'before',
        'after',
      ]);
    });

    it('keeps only visible text from other raw HTML and inline tags', () => {
      const doc = markdownToDocument(
        '<div onclick="alert(1)"><b>Hi</b> &amp; bye</div>\n\nx <img src=x onerror=alert(1)> <span style="x">y</span>'
      );
      const json = JSON.stringify(doc);
      expect(json).not.toMatch(/onclick|onerror|<|style=/);
      expect(doc.content?.[0]?.content?.[0]?.text).toBe('Hi & bye');
    });

    it('removes unsafe link and image URLs but keeps their text', () => {
      const doc = markdownToDocument(
        '[click](javascript:alert(1)) [d](data:text/html,x) [p](//evil.test)\n\n![img](javascript:alert(1)) ![svg](data:image/svg+xml,x)'
      );
      const json = JSON.stringify(doc);
      expect(json).not.toMatch(/javascript|data:|evil|imageResize|"link"/);
      expect(allText(doc)).toContain('click');
      expect(allText(doc)).toContain('svg');
    });
  });

  it('round-trips exported Markdown back to an equivalent document', () => {
    const source =
      '# Title\n\nSome **bold** text with [a link](https://a.test).\n\n- [x] done\n- [ ] todo\n\n```js\nlet a = 1;\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n';
    const doc = markdownToDocument(source);
    expect(documentToMarkdown(doc)).toBe(source);
    expect(markdownToDocument(documentToMarkdown(doc))).toEqual(doc);
  });

  it('round-trips escaped punctuation as literal text', () => {
    const doc = markdownToDocument(
      documentToMarkdown({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: '# *not* [md] a|b' }],
          },
        ],
      })
    );
    expect(doc.content?.[0]?.content).toEqual([
      { type: 'text', text: '# *not* [md] a|b' },
    ]);
  });
});
