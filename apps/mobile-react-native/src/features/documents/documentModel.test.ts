import {
  buildDocumentMentionAttrs,
  buildHighlightMark,
  buildTextColorMark,
  clearHighlightFromMarks,
  createCustomDateMention,
  filterDocumentMentions,
  getDateMentionOptions,
  startsDocumentMention,
  validateDocumentLinkInput,
} from './documentEditHelpers';
import {
  deepCloneJsonValue,
  deepEqualJsonValue,
  extractDocumentPlainText,
  parseStoredDocument,
  serializeForSave,
  serializeStoredDocument,
  updatePlainTextDocument,
  updateTipTapDocument,
} from './documentModel';
import type { TipTapDocumentNode, TipTapNode } from './editTypes';

const richWebDocument: TipTapDocumentNode = {
  type: 'doc',
  schemaVersion: 2,
  content: [
    {
      type: 'heading',
      attrs: { level: 1, textAlign: null },
      content: [{ type: 'text', text: 'Quarterly Launch Spec' }],
    },
    {
      type: 'heading',
      attrs: { level: 4, textAlign: 'center' },
      content: [{ type: 'text', text: 'Subheading 4' }],
    },
    {
      type: 'paragraph',
      attrs: { textAlign: 'right' },
      content: [
        { type: 'text', text: 'Bold ', marks: [{ type: 'bold' }] },
        {
          type: 'text',
          text: 'styled',
          marks: [
            { type: 'italic' },
            { type: 'underline' },
            { type: 'strike' },
          ],
        },
        {
          type: 'text',
          text: ' tinted',
          marks: [
            {
              type: 'highlight',
              attrs: {
                color: 'var(--calendar-bg-yellow)',
                textColor: 'var(--yellow)',
              },
            },
          ],
        },
        {
          type: 'text',
          text: ' red',
          marks: [
            {
              type: 'textStyle',
              attrs: { color: 'var(--red)', backgroundColor: null },
            },
          ],
        },
        {
          type: 'text',
          text: ' link',
          marks: [
            {
              type: 'link',
              attrs: {
                href: 'https://tuturuuu.com/docs',
                target: '_blank',
                rel: 'noopener noreferrer nofollow',
                class: null,
              },
            },
          ],
        },
        { type: 'hardBreak' },
        {
          type: 'mention',
          attrs: {
            userId: null,
            entityId: 'task-42',
            entityType: 'task',
            displayName: '42',
            avatarUrl: null,
            subtitle: 'Ship mobile editor',
            priority: 'high',
            listColor: 'BLUE',
            assignees: JSON.stringify([{ id: 'u-1', display_name: 'Linh' }]),
            workspaceId: 'ws-1',
          },
        },
        {
          type: 'citation',
          attrs: {
            citationId: 'c-1',
            itemId: 'i-1',
            snapshot: { title: 'Paper A', year: 2026 },
            locator: 'p. 4',
            suppressAuthor: false,
          },
        },
      ],
    },
    {
      type: 'imageResize',
      attrs: {
        src: '/api/v1/workspaces/ws-1/storage/share?path=ws-1%2Fdocuments%2Fchart.png',
        alt: 'Chart',
        title: null,
        width: '320',
        height: null,
        containerStyle: 'width: 320px; height: auto;',
        wrapperStyle: 'display: flex;',
      },
    },
    {
      type: 'table',
      tableMeta: { source: 'web' },
      content: [
        {
          type: 'tableRow',
          rowKey: 'r-0',
          content: [
            {
              type: 'tableHeader',
              attrs: { colspan: 2, rowspan: 1, colwidth: [180, 180] },
              content: [
                {
                  type: 'paragraph',
                  attrs: { textAlign: null },
                  content: [
                    { type: 'text', text: 'Owner', marks: [{ type: 'bold' }] },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              attrs: { colspan: 1, rowspan: 1, colwidth: null },
              content: [
                {
                  type: 'paragraph',
                  attrs: { textAlign: null },
                  content: [{ type: 'text', text: 'Minh' }],
                },
              ],
            },
            {
              type: 'tableCell',
              attrs: { colspan: 1, rowspan: 1, colwidth: null },
              content: [
                {
                  type: 'bulletList',
                  content: [
                    {
                      type: 'listItem',
                      content: [
                        {
                          type: 'paragraph',
                          content: [
                            { type: 'text', text: 'Nested list in cell' },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Parent' }] },
            {
              type: 'orderedList',
              attrs: { start: 3, type: null },
              content: [
                {
                  type: 'listItem',
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: 'Child' }],
                    },
                    {
                      type: 'codeBlock',
                      attrs: { language: 'typescript' },
                      content: [{ type: 'text', text: 'const x = 1;' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: 'indeterminate' },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Halfway' }] },
          ],
        },
      ],
    },
    {
      type: 'details',
      content: [
        {
          type: 'detailsSummary',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Hidden details' }],
        },
        {
          type: 'detailsContent',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Body' }] },
          ],
        },
      ],
    },
    {
      type: 'futureWebNode',
      attrs: { answer: 42, nested: { keep: [true, null, 'exact'] } },
      customProp: 'must-survive',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Unknown' }] },
      ],
    },
  ],
};

const simpleEditableTipTapDoc: TipTapDocumentNode = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 2, textAlign: 'left' },
      content: [{ type: 'text', text: 'Release Notes' }],
    },
    {
      type: 'paragraph',
      attrs: { textAlign: null },
      content: [
        { type: 'text', text: 'Read ', marks: [{ type: 'bold' }] },
        {
          type: 'text',
          text: 'docs',
          marks: [
            {
              type: 'link',
              attrs: { href: 'https://tuturuuu.com/docs', target: '_blank' },
            },
          ],
        },
        {
          type: 'text',
          text: ' now',
          marks: [buildHighlightMark('blue'), buildTextColorMark('red')],
        },
      ],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: true },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Check' }] },
          ],
        },
      ],
    },
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableHeader',
              attrs: { colspan: 1, rowspan: 1, colwidth: null },
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Item' }],
                },
              ],
            },
          ],
        },
      ],
    },
    { type: 'horizontalRule' },
  ],
};

describe('documentModel lossless round-trip and editability', () => {
  test('round-trips a rich web document as JSON string preserving every block, mark, attr, and unknown field', () => {
    const raw = JSON.stringify(richWebDocument);
    const model = parseStoredDocument(raw);

    expect(model.kind).toBe('tiptap');
    if (model.kind !== 'tiptap') return;

    const out = serializeStoredDocument(model);
    expect(out).toBe(raw);
    expect(deepEqualJsonValue(JSON.parse(out as string), richWebDocument)).toBe(
      true
    );
  });

  test('round-trips a rich web document as JSON object with complete structural equality and isolation', () => {
    const inputCopy = JSON.parse(
      JSON.stringify(richWebDocument)
    ) as TipTapDocumentNode;
    const model = parseStoredDocument(inputCopy);

    // Mutate input after parse; model must remain unaffected.
    (inputCopy as Record<string, unknown>).schemaVersion = 999;

    const serialized = serializeStoredDocument(model);
    expect(deepEqualJsonValue(serialized, richWebDocument)).toBe(true);
    expect(JSON.stringify(serialized)).toBe(JSON.stringify(richWebDocument));
  });

  test('round-trips a very long document (2,500 blocks) completely without truncation or stack overflow', () => {
    const blocks: TipTapNode[] = [];
    for (let i = 0; i < 2500; i += 1) {
      blocks.push({
        type: 'paragraph',
        attrs: { textAlign: i % 3 === 0 ? 'center' : null },
        content: [
          {
            type: 'text',
            text: `Block ${i} with exact text`,
            ...(i % 5 === 0 ? { marks: [buildHighlightMark('green')] } : {}),
          },
        ],
      });
    }
    const longDoc: TipTapDocumentNode = { type: 'doc', content: blocks };
    const raw = JSON.stringify(longDoc);

    const model = parseStoredDocument(raw);
    const out = serializeStoredDocument(model);

    expect(out).toBe(raw);
    expect(model.kind).toBe('tiptap');
    expect(model.editability.editable).toBe(true);
    expect(deepEqualJsonValue(JSON.parse(out as string), longDoc)).toBe(true);
  });

  test('opens documents with unsupported blocks, marks, attrs, or unknown fields read-only and refuses saving', () => {
    const model = parseStoredDocument(richWebDocument);

    expect(model.editability.editable).toBe(false);
    expect(model.editability.reasons.length).toBeGreaterThan(0);

    const saveResult = serializeForSave(model);
    expect(saveResult.ok).toBe(false);
    if (!saveResult.ok) {
      expect(saveResult.reason).toBe('read-only');
    }

    if (model.kind === 'tiptap') {
      const attempted = updateTipTapDocument(model, simpleEditableTipTapDoc);
      expect(attempted).toBe(model);
      expect(
        deepEqualJsonValue(serializeStoredDocument(attempted), richWebDocument)
      ).toBe(true);
    }
  });

  test('allows editing and saving when every block, mark, and attribute is supported on mobile', () => {
    const model = parseStoredDocument(simpleEditableTipTapDoc);
    expect(model.editability.editable).toBe(true);
    expect(model.editability.reasons).toEqual([]);

    const saveResult = serializeForSave(model);
    expect(saveResult.ok).toBe(true);
    if (saveResult.ok) {
      expect(
        deepEqualJsonValue(saveResult.content, simpleEditableTipTapDoc)
      ).toBe(true);
    }
  });

  test('keeps plain-text documents as plain text and never converts them to TipTap JSON by itself', () => {
    for (const raw of [
      '',
      'Quarterly plan\nLine 2',
      '{not valid json',
      '{"hello":1}',
    ]) {
      const parsed = parseStoredDocument(raw);
      expect(parsed.kind).toBe('plain-text');
      expect(serializeStoredDocument(parsed)).toBe(raw);

      if (parsed.kind === 'plain-text') {
        const updated = updatePlainTextDocument(parsed, `${raw}!`);
        expect(updated.kind).toBe('plain-text');
        const saved = serializeForSave(updated);
        expect(saved).toEqual({ ok: true, content: `${raw}!` });
      }
    }
  });

  test('extractDocumentPlainText separates multi-paragraph blocks and keeps empty paragraphs', () => {
    const multiDoc: TipTapDocumentNode = {
      type: 'doc',
      content: [
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'First' }] },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Second' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Third' }] },
        { type: 'paragraph' },
      ],
    };
    expect(extractDocumentPlainText(parseStoredDocument(multiDoc))).toBe(
      '\nFirst\n\nSecond\nThird\n'
    );
  });

  test('deepCloneJsonValue keeps own __proto__, constructor, and prototype keys as plain data', () => {
    const rawJson =
      '{"type":"doc","__proto__":{"polluted":true},"constructor":"keep-c","prototype":"keep-p","content":[]}';
    const parsed = JSON.parse(rawJson) as TipTapDocumentNode;
    const cloned = deepCloneJsonValue(parsed) as Record<string, unknown>;

    expect(Object.getPrototypeOf(cloned)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(cloned, '__proto__')).toBe(
      true
    );
    expect(Object.getOwnPropertyDescriptor(cloned, '__proto__')?.value).toEqual(
      {
        polluted: true,
      }
    );
    expect(cloned['constructor']).toBe('keep-c');
    expect(cloned['prototype']).toBe('keep-p');
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  test('never produces HTML from document content', () => {
    const htmlLikeDoc: TipTapDocumentNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '<script>alert(1)</script> & <b>hi</b>' },
          ],
        },
      ],
    };
    const model = parseStoredDocument(htmlLikeDoc);
    const preview = extractDocumentPlainText(model);

    expect(preview).toBe('<script>alert(1)</script> & <b>hi</b>');
    expect(typeof serializeStoredDocument(model)).toBe('object');
  });
});

describe('documentEditHelpers', () => {
  test('validates http/https with host, mailto, plain tel, and own workspace file links, and refuses everything else with the address', () => {
    expect(validateDocumentLinkInput('')).toEqual({ kind: 'clear' });
    expect(validateDocumentLinkInput('   ')).toEqual({ kind: 'clear' });

    expect(validateDocumentLinkInput('https://tuturuuu.com/docs')).toEqual({
      kind: 'valid',
      scheme: 'https',
      host: 'tuturuuu.com',
      displayTarget: 'tuturuuu.com',
      href: 'https://tuturuuu.com/docs',
    });
    expect(validateDocumentLinkInput('http://docs.example.org/a')).toEqual({
      kind: 'valid',
      scheme: 'http',
      host: 'docs.example.org',
      displayTarget: 'docs.example.org',
      href: 'http://docs.example.org/a',
    });
    expect(validateDocumentLinkInput('tuturuuu.com/plan')).toEqual({
      kind: 'valid',
      scheme: 'https',
      host: 'tuturuuu.com',
      displayTarget: 'tuturuuu.com',
      href: 'https://tuturuuu.com/plan',
    });
    expect(validateDocumentLinkInput('mailto:linh@example.com')).toEqual({
      kind: 'valid',
      scheme: 'mailto',
      host: null,
      displayTarget: 'linh@example.com',
      href: 'mailto:linh@example.com',
    });
    expect(validateDocumentLinkInput('tel:%2B1%20(555)%20123-45.67')).toEqual({
      kind: 'valid',
      scheme: 'tel',
      host: null,
      displayTarget: '+1 (555) 123-45.67',
      href: 'tel:%2B1%20(555)%20123-45.67',
    });
    expect(
      validateDocumentLinkInput(
        '/api/v1/workspaces/ws-1/storage/share?path=a.pdf',
        { workspaceId: 'ws-1' }
      )
    ).toEqual({
      kind: 'valid',
      scheme: 'workspace-file',
      host: null,
      displayTarget: '/api/v1/workspaces/ws-1/storage/share?path=a.pdf',
      href: '/api/v1/workspaces/ws-1/storage/share?path=a.pdf',
    });

    for (const bad of [
      'javascript:alert(1)',
      'JAVASCRIPT:void(0)',
      'data:text/html,<b>x</b>',
      'file:///etc/passwd',
      'ftp://files.example.com',
      '//evil.example.com',
      'https://user:pass@tuturuuu.com',
      'https://',
      'https://has space.com',
      'tel:*#06#',
      'tel:123+456',
      'tel:+123%23',
      'tel:+',
      'mailto:linh@example.com%0ABcc:evil@example.com',
      '/api/v1/workspaces/ws-other/storage/share?path=a.pdf',
      '/api/v1/workspaces/ws-1/storage/share',
    ]) {
      expect(validateDocumentLinkInput(bad, { workspaceId: 'ws-1' })).toEqual({
        kind: 'invalid',
        address: bad,
      });
    }
  });

  test('builds swatch marks matching web CSS variables and clears highlight without dropping text color', () => {
    const highlight = buildHighlightMark('red');
    const textColor = buildTextColorMark('blue');
    expect(highlight).toEqual({
      type: 'highlight',
      attrs: { color: 'var(--calendar-bg-red)', textColor: 'var(--red)' },
    });
    expect(textColor).toEqual({
      type: 'textStyle',
      attrs: { color: 'var(--blue)' },
    });
    expect(clearHighlightFromMarks([highlight, textColor])).toEqual([
      textColor,
    ]);
  });

  test('builds mention attrs, date shortcuts, mention filters, and @ triggers matching Flutter', () => {
    const attrs = buildDocumentMentionAttrs({
      id: 't-1',
      label: 'Ship docs',
      type: 'task',
      displayNumber: 12,
      priority: 'high',
      listColor: 'BLUE',
      workspaceId: 'ws-1',
      assignees: [{ id: 'u-1', display_name: 'Linh' }],
    });
    expect(attrs).toEqual({
      userId: null,
      entityId: 't-1',
      entityType: 'task',
      displayName: '12',
      avatarUrl: null,
      subtitle: 'Ship docs',
      priority: 'high',
      listColor: 'BLUE',
      assignees: JSON.stringify([{ id: 'u-1', display_name: 'Linh' }]),
      workspaceId: 'ws-1',
    });

    const dates = getDateMentionOptions(new Date(2026, 10, 25));
    expect(dates.map((d) => d.id)).toEqual([
      'today',
      'tomorrow',
      'next-week',
      'next-month',
    ]);
    expect(
      filterDocumentMentions(dates, 'hôm', (o) =>
        o.id === 'today' ? 'Hôm nay' : o.label
      ).map((d) => d.id)
    ).toEqual(['today']);

    const custom = createCustomDateMention(new Date(Date.UTC(2026, 11, 26)));
    expect(custom.id.startsWith('custom-')).toBe(true);

    expect(startsDocumentMention('@', 0)).toBe(true);
    expect(startsDocumentMention('hi @', 3)).toBe(true);
    expect(startsDocumentMention('a@b', 1)).toBe(false);
  });
});
