import schemaSpec from '../../../../docs-realtime/src/docs-schema.json';
import { richTextValidationSpec } from '@tuturuuu/ui/text-editor/schema';
import { describe, expect, it } from 'vitest';
import { markdownToDocument } from '@tuturuuu/docs-core/markdown';
import { projectDocsContent, seedDocsContent } from './realtime-content';

describe('Docs realtime seed and JSON projection', () => {
  it.each([null, '', { type: 'doc', content: [] }, '{"type":"doc"}'])(
    'seeds empty documents once with an editable paragraph (%j)',
    (input) => {
      expect(projectDocsContent(seedDocsContent(input))).toMatchObject({
        type: 'doc',
        content: [{ type: 'paragraph' }],
      });
    }
  );

  it('round-trips legacy JSON strings with citations, inline metadata and images', () => {
    const content = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'citation',
              attrs: {
                citationId: 'cite-1',
                itemId: 'item-1',
                snapshot: { title: 'Reference', authors: [{ name: 'Author' }] },
                locator: { label: 'page', value: '42' },
                suppressAuthor: true,
              },
            },
            {
              type: 'text',
              text: 'emphasis',
              marks: [{ type: 'textStyle', attrs: { color: '#657a84' } }],
            },
          ],
        },
        {
          type: 'imageResize',
          attrs: {
            src: 'https://example.com/image.png',
            alt: 'Alt text',
            title: 'Image title',
          },
        },
      ],
    };
    const result = projectDocsContent(seedDocsContent(JSON.stringify(content)));
    expect(result).toMatchObject(content);
  });

  it('preserves tables, formatting and imported Markdown', () => {
    const imported = markdownToDocument(
      [
        '# Title',
        '',
        '**Bold** and [link](https://example.com).',
        '',
        '| First | Second |',
        '| --- | --- |',
        '| 1 | 2 |',
        '',
        '- [x] Done',
      ].join('\n')
    );
    expect(projectDocsContent(seedDocsContent(imported))).toMatchObject(
      imported
    );
  });

  it('fails closed when migration would discard unknown fields or nodes', () => {
    expect(() =>
      seedDocsContent({ type: 'doc', content: [{ type: 'unknown' }] })
    ).toThrow();
    expect(() =>
      seedDocsContent({
        type: 'doc',
        content: [{ type: 'paragraph', attrs: { unsupported: 'keep' } }],
      })
    ).toThrow();
  });
});

it('keeps the Worker validation schema in sync with TipTap', () => {
  expect(schemaSpec).toEqual(richTextValidationSpec());
});
