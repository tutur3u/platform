import { describe, expect, it } from 'vitest';
import { collapseNewlineWhitespace, documentToMarkdown } from './to-markdown';
import type { DocNode } from './types';

const text = (value: string, marks?: DocNode['marks']): DocNode =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const p = (...content: DocNode[]): DocNode => ({ type: 'paragraph', content });
const doc = (...content: DocNode[]): DocNode => ({ type: 'doc', content });

describe('documentToMarkdown', () => {
  it('returns an empty string for missing or empty documents', () => {
    expect(documentToMarkdown(null)).toBe('');
    expect(documentToMarkdown(doc())).toBe('');
  });

  it('serializes headings, marks and links as GFM', () => {
    const markdown = documentToMarkdown(
      doc(
        { type: 'heading', attrs: { level: 2 }, content: [text('Plan')] },
        p(
          text('bold', [{ type: 'bold' }]),
          text(' and '),
          text('both ', [{ type: 'italic' }]),
          text('gone', [{ type: 'strike' }]),
          text(' '),
          text('x = `y`', [{ type: 'code' }]),
          text(' '),
          text('docs', [{ type: 'link', attrs: { href: 'https://a.test/x' } }]),
          text(' plain', [{ type: 'highlight' }, { type: 'underline' }])
        )
      )
    );
    expect(markdown).toBe(
      '## Plan\n\n**bold** and *both* ~~gone~~ `` x = `y` `` [docs](https://a.test/x) plain\n'
    );
  });

  it('joins adjacent nodes sharing a link and drops unsafe hrefs', () => {
    const link = { type: 'link', attrs: { href: 'https://a.test' } };
    const markdown = documentToMarkdown(
      doc(
        p(text('one ', [link]), text('two', [link, { type: 'bold' }])),
        p(
          text('bad', [
            { type: 'link', attrs: { href: 'javascript:alert(1)' } },
          ])
        )
      )
    );
    expect(markdown).toBe('[one **two**](https://a.test)\n\nbad\n');
  });

  it('escapes Markdown syntax in plain text', () => {
    const markdown = documentToMarkdown(
      doc(p(text('# not a heading *and* a|pipe [x] <b>')), p(text('1. item')))
    );
    expect(markdown).toBe(
      '\\# not a heading \\*and\\* a\\|pipe \\[x\\] \\<b\\>\n\n1\\. item\n'
    );
  });

  it('serializes nested bullet, ordered and task lists', () => {
    const item = (label: string, ...rest: DocNode[]): DocNode => ({
      type: 'listItem',
      content: [p(text(label)), ...rest],
    });
    const markdown = documentToMarkdown(
      doc(
        {
          type: 'bulletList',
          content: [
            item('a', { type: 'bulletList', content: [item('a1')] }),
            item('b'),
          ],
        },
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [item('c'), item('d')],
        },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: true },
              content: [p(text('done'))],
            },
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [p(text('todo'))],
            },
          ],
        }
      )
    );
    expect(markdown).toBe(
      '- a\n  - a1\n- b\n\n3. c\n4. d\n\n- [x] done\n- [ ] todo\n'
    );
  });

  it('serializes code blocks with language and a fence longer than the code', () => {
    const markdown = documentToMarkdown(
      doc({
        type: 'codeBlock',
        attrs: { language: 'ts' },
        content: [text('const a = "```";')],
      })
    );
    expect(markdown).toBe('````ts\nconst a = "```";\n````\n');
  });

  it('serializes blockquotes, rules, images and tables', () => {
    const cell = (type: string, value: string): DocNode => ({
      type,
      content: [p(text(value))],
    });
    const markdown = documentToMarkdown(
      doc(
        { type: 'blockquote', content: [p(text('quote')), p(text('more'))] },
        { type: 'horizontalRule' },
        {
          type: 'imageResize',
          attrs: { src: '/api/v1/a b.png', alt: 'Chart' },
        },
        {
          type: 'imageResize',
          attrs: { src: 'javascript:alert(1)', alt: 'x' },
        },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                cell('tableHeader', 'Name'),
                cell('tableHeader', 'Note'),
              ],
            },
            { type: 'tableRow', content: [cell('tableCell', 'a|b')] },
          ],
        }
      )
    );
    expect(markdown).toBe(
      [
        '> quote\n>\n> more',
        '---',
        '![Chart](</api/v1/a b.png>)',
        'x',
        '| Name | Note |\n| --- | --- |\n| a\\|b |  |',
      ].join('\n\n') + '\n'
    );
  });

  it('uses GFM hard breaks inside paragraphs', () => {
    expect(
      documentToMarkdown(
        doc(p(text('line one'), { type: 'hardBreak' }, text('- two')))
      )
    ).toBe('line one\\\n\\- two\n');
  });

  it('exports toggles as a bold summary followed by their content', () => {
    expect(
      documentToMarkdown(
        doc({
          type: 'details',
          content: [
            { type: 'detailsSummary', content: [text('More')] },
            { type: 'detailsContent', content: [p(text('Hidden'))] },
          ],
        })
      )
    ).toBe('**More**\n\nHidden\n');
  });

  it('handles repeated interior and edge whitespace in inline marks and table cells in linear time', () => {
    const repeatedTabs = '\t'.repeat(80_000);
    const startInline = performance.now();
    expect(
      documentToMarkdown(
        doc(p(text(`${repeatedTabs}bold${repeatedTabs}`, [{ type: 'bold' }])))
      )
    ).toBe(`${repeatedTabs}**bold**${repeatedTabs}\n`);
    expect(
      documentToMarkdown(doc(p(text(`a${repeatedTabs}b`, [{ type: 'bold' }]))))
    ).toBe(`**a${repeatedTabs}b**\n`);
    expect(performance.now() - startInline).toBeLessThan(1000);

    const startCell = performance.now();
    expect(collapseNewlineWhitespace(`${repeatedTabs}cell`)).toBe('cell');
    expect(collapseNewlineWhitespace(`a${repeatedTabs}b`)).toBe(
      `a${repeatedTabs}b`
    );
    expect(
      collapseNewlineWhitespace(`a${repeatedTabs}\n${repeatedTabs}b`)
    ).toBe('a b');
    expect(performance.now() - startCell).toBeLessThan(1000);
  });

  it('handles repeated-unit whitespace and newline separator fuzz at N=40 in inline marks and cells', () => {
    const N = 40;
    const wsUnits = [' \t', '\t ', '  \u00a0', '\r \t', ' \n ', '\t\n\t'];
    const tokenUnits = ['ab ', '\tcd', 'ef\t', 'g h'];
    const start = performance.now();
    for (const ws of wsUnits) {
      for (const tok of tokenUnits) {
        const inlineSample = `${ws.repeat(N)}bold${ws.repeat(N)}`;
        const rendered = documentToMarkdown(
          doc(p(text(inlineSample, [{ type: 'bold' }])))
        );
        expect(rendered).toBe(`${ws.repeat(N)}**bold**${ws.repeat(N)}\n`);

        const cellSample = `${ws.repeat(N)}${(tok + ws).repeat(N)}end${ws.repeat(N)}`;
        const collapsed = collapseNewlineWhitespace(cellSample);
        expect(collapsed.includes('\n')).toBe(false);
        expect(collapsed.startsWith(' ') || collapsed.endsWith(' ')).toBe(
          false
        );
        expect(collapsed.endsWith('end')).toBe(true);
      }
    }
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
