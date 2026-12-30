import type { TipTapDocumentNode } from '../documents/editTypes';
import {
  buildNoteMentionAttrs,
  extractNoteChecklistItems,
  extractNoteExternalLinks,
  extractNoteMentions,
  replaceTipTapChecklistItemWithTaskMention,
  resolveHostWorkspaceLinks,
  selectChecklistItemAtCursor,
  togglePlainTextChecklistLine,
  toggleTipTapChecklistItem,
  updateTipTapExternalLink,
  validateNoteLinkUrl,
} from './noteChecklistAndLinks';
import {
  assessNoteTipTapEditability,
  buildDefaultNoteTableNode,
  getNoteBodyEditability,
  isPlainTipTapDocument,
  parseStoredNote,
  plainTextToTipTapDoc,
  plainTipTapDocToPlainText,
  serializeNoteContentForSave,
  updateFormattedNoteDoc,
  updatePlainTextNote,
} from './noteModel';
import type { NoteLinkOption } from './partsTypes';

const FORMATTED_NOTE_WITH_UNKNOWN: TipTapDocumentNode = {
  type: 'doc',
  customServerMeta: 'preserve-me',
  content: [
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'Roadmap' }],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Ship notes screen' }],
            },
          ],
        },
        {
          type: 'taskItem',
          attrs: { checked: true },
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Review spec',
                  marks: [
                    {
                      type: 'link',
                      attrs: { href: 'https://docs.example.com/spec' },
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
};

const EDITABLE_RICH_NOTE: TipTapDocumentNode = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 1 },
      content: [{ type: 'text', text: 'Sprint Notes' }],
    },
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'Highlighted',
          marks: [{ type: 'highlight', attrs: { color: '#FFF59D' } }],
        },
        { type: 'text', text: ' ' },
        {
          type: 'mention',
          attrs: {
            entityId: 'meet-1',
            entityType: 'meeting',
            displayName: 'Weekly Sync',
            workspaceId: 'ws-1',
          },
        },
      ],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'First item' }],
            },
          ],
        },
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Second item' }],
            },
          ],
        },
        {
          type: 'taskItem',
          attrs: { checked: true },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Third item' }],
            },
          ],
        },
      ],
    },
  ],
};

describe('noteModel', () => {
  test('plain string stays plain text and never converts to TipTap', () => {
    const model = parseStoredNote('Buy coffee\nCall team');
    expect(model.hasFormatting).toBe(false);
    expect(model.documentModel.kind).toBe('plain-text');

    const status = getNoteBodyEditability(model, {
      locked: false,
      canEdit: true,
      hasEditorSurface: false,
      noteId: 'n-1',
    });
    expect(status.editable).toBe(true);

    const updated = updatePlainTextNote(model, 'Buy tea');
    const saved = serializeNoteContentForSave(updated, true);
    expect(saved).toEqual({ ok: true, content: 'Buy tea' });
  });

  test('plain-paragraph TipTap doc has no formatting and edits in plain field without loss', () => {
    const plainDoc: TipTapDocumentNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Line one' }] },
      ],
    };
    expect(isPlainTipTapDocument(plainDoc)).toBe(true);
    const model = parseStoredNote(plainDoc);
    expect(model.hasFormatting).toBe(false);

    const updated = updatePlainTextNote(model, 'Line one\nLine two');
    const saved = serializeNoteContentForSave(updated, true);
    expect(saved).toEqual({
      ok: true,
      content: plainTextToTipTapDoc('Line one\nLine two'),
    });
  });

  test('plain-paragraph TipTap doc read/write round-trips empty lines at start, middle, and end identically', () => {
    const samples = [
      '\nLine one\n\nLine two\n',
      '\n\n',
      '\nLeading',
      'Trailing\n',
      'First\nSecond\nThird',
      '',
    ];
    for (const sample of samples) {
      const doc = plainTextToTipTapDoc(sample);
      expect(isPlainTipTapDocument(doc)).toBe(true);
      expect(plainTipTapDocToPlainText(doc)).toBe(sample);

      const parsed = parseStoredNote(doc);
      expect(parsed.hasFormatting).toBe(false);
      expect(parsed.plainText).toBe(sample);

      const rewritten = plainTextToTipTapDoc(parsed.plainText);
      expect(rewritten).toEqual(doc);
      expect(plainTipTapDocToPlainText(rewritten)).toBe(sample);
    }
  });

  test('copying note content keeps own __proto__, constructor, and prototype keys as plain data', () => {
    const rawJson =
      '{"type":"doc","__proto__":{"polluted":true},"constructor":"c","prototype":"p","content":[{"type":"paragraph","content":[{"type":"text","text":"Hi"}]}]}';
    const rawDoc = JSON.parse(rawJson) as TipTapDocumentNode;
    const parsed = parseStoredNote(rawDoc);
    expect(parsed.documentModel.kind).toBe('tiptap');
    if (parsed.documentModel.kind !== 'tiptap') return;

    const storedDoc = parsed.documentModel.doc as Record<string, unknown>;
    expect(Object.getPrototypeOf(storedDoc)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(storedDoc, '__proto__')).toBe(
      true
    );
    expect(
      Object.getOwnPropertyDescriptor(storedDoc, '__proto__')?.value
    ).toEqual({ polluted: true });
    expect(storedDoc['constructor']).toBe('c');
    expect(storedDoc['prototype']).toBe('p');
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  test('note with checklists, links, headings and unknown fields opens read-only and never saves as plain text', () => {
    const model = parseStoredNote(FORMATTED_NOTE_WITH_UNKNOWN);
    expect(model.hasFormatting).toBe(true);
    expect(model.editability.editable).toBe(false);
    expect(model.editability.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'unknown-field',
          detail: 'customServerMeta',
        }),
      ])
    );

    const withSurface = getNoteBodyEditability(model, {
      locked: false,
      canEdit: true,
      hasEditorSurface: true,
      noteId: 'n-1',
    });
    expect(withSurface.editable).toBe(false);
    expect(withSurface.reason).toBe('unsupported-formatting');

    // Attempting plain-text overwrite does nothing.
    expect(updatePlainTextNote(model, 'Plain overwrite')).toBe(model);
    expect(serializeNoteContentForSave(model, withSurface.editable)).toEqual({
      ok: false,
      reason: 'read-only',
    });
  });

  test('formatted note with Flutter Notes features requires editorSurface to edit and keeps all blocks/marks', () => {
    const report = assessNoteTipTapEditability(EDITABLE_RICH_NOTE);
    expect(report.editable).toBe(true);

    const model = parseStoredNote(EDITABLE_RICH_NOTE);
    expect(model.hasFormatting).toBe(true);

    const withoutSurface = getNoteBodyEditability(model, {
      locked: false,
      canEdit: true,
      hasEditorSurface: false,
      noteId: 'n-2',
    });
    expect(withoutSurface.editable).toBe(false);
    expect(withoutSurface.reason).toBe('no-editor-surface');

    const withSurface = getNoteBodyEditability(model, {
      locked: false,
      canEdit: true,
      hasEditorSurface: true,
      noteId: 'n-2',
    });
    expect(withSurface.editable).toBe(true);

    const edited = updateFormattedNoteDoc(model, EDITABLE_RICH_NOTE);
    const saved = serializeNoteContentForSave(edited, true);
    expect(saved).toEqual({ ok: true, content: EDITABLE_RICH_NOTE });
  });

  test('locked note is never editable', () => {
    const model = parseStoredNote('Private');
    const status = getNoteBodyEditability(model, {
      locked: true,
      canEdit: true,
      hasEditorSurface: true,
      noteId: 'n-3',
    });
    expect(status.editable).toBe(false);
    expect(status.reason).toBe('locked');
  });

  test('buildDefaultNoteTableNode builds Flutter 3x3 table with header row', () => {
    const table = buildDefaultNoteTableNode();
    expect(table.type).toBe('table');
    expect(table.content).toHaveLength(3);
    expect(table.content?.[0]?.content?.map((c) => c.type)).toEqual([
      'tableHeader',
      'tableHeader',
      'tableHeader',
    ]);
    expect(table.content?.[1]?.content?.map((c) => c.type)).toEqual([
      'tableCell',
      'tableCell',
      'tableCell',
    ]);
  });
});

describe('noteChecklistAndLinks', () => {
  test('toggling a TipTap checklist item changes ONLY that line', () => {
    const nextDoc = toggleTipTapChecklistItem(EDITABLE_RICH_NOTE, 1);
    const before = extractNoteChecklistItems(
      parseStoredNote(EDITABLE_RICH_NOTE)
    );
    const after = extractNoteChecklistItems(parseStoredNote(nextDoc));

    expect(before.map((i) => i.checked)).toEqual([false, false, true]);
    expect(after.map((i) => i.checked)).toEqual([false, true, true]);
    expect(after.map((i) => i.text)).toEqual([
      'First item',
      'Second item',
      'Third item',
    ]);
  });

  test('toggling a plain-text checklist line changes ONLY that line', () => {
    const body = 'Heading\n- [ ] Alpha\n- [x] Beta\n- [ ] Gamma';
    const next = togglePlainTextChecklistLine(body, 1);
    expect(next).toBe('Heading\n- [x] Alpha\n- [x] Beta\n- [ ] Gamma');
  });

  test('selectChecklistItemAtCursor picks exact checklist line and ignores ordinary text', () => {
    const model = parseStoredNote(EDITABLE_RICH_NOTE);
    const items = extractNoteChecklistItems(model);
    expect(items).toHaveLength(3);

    // Cursor inside heading (offset 3) returns null.
    expect(selectChecklistItemAtCursor(model, 3)).toBeNull();

    // Cursor inside second checklist item returns exact second item.
    const second = items[1]!;
    const selected = selectChecklistItemAtCursor(model, second.start + 2);
    expect(selected?.text).toBe('Second item');
    expect(selected?.index).toBe(1);

    // Replacing that checklist item with a task mention keeps all other lines intact.
    const replaced = replaceTipTapChecklistItemWithTaskMention(
      EDITABLE_RICH_NOTE,
      selected!,
      'task-99',
      'ws-1'
    );
    const afterItems = extractNoteChecklistItems(parseStoredNote(replaced));
    expect(afterItems[0]?.text).toBe('First item');
    expect(afterItems[2]?.text).toBe('Third item');
    const mentions = extractNoteMentions(replaced, { workspaceId: 'ws-1' });
    expect(mentions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'task-99',
          kind: 'task',
          displayName: 'Second item',
        }),
      ])
    );
    // Repeating conversion on the already-replaced line or a changed line does nothing.
    const twice = replaceTipTapChecklistItemWithTaskMention(
      replaced,
      selected!,
      'task-100',
      'ws-1'
    );
    expect(twice).toBe(replaced);

    const editedDoc = replaceTipTapChecklistItemWithTaskMention(
      EDITABLE_RICH_NOTE,
      { ...selected!, text: 'Different text' },
      'task-101',
      'ws-1'
    );
    expect(editedDoc).toBe(EDITABLE_RICH_NOTE);
  });

  test('external link validation allows http/https, mailto, plain tel, and own workspace file links, refusing all else with address', () => {
    expect(validateNoteLinkUrl('https://docs.example.com/path')).toEqual({
      kind: 'valid',
      scheme: 'https',
      host: 'docs.example.com',
      displayTarget: 'docs.example.com',
      href: 'https://docs.example.com/path',
    });
    expect(validateNoteLinkUrl('http://intranet.example.com')).toEqual({
      kind: 'valid',
      scheme: 'http',
      host: 'intranet.example.com',
      displayTarget: 'intranet.example.com',
      href: 'http://intranet.example.com',
    });
    expect(validateNoteLinkUrl('mailto:a@example.com')).toEqual({
      kind: 'valid',
      scheme: 'mailto',
      host: null,
      displayTarget: 'a@example.com',
      href: 'mailto:a@example.com',
    });
    expect(validateNoteLinkUrl('tel:+1 (555) 234-5678')).toEqual({
      kind: 'valid',
      scheme: 'tel',
      host: null,
      displayTarget: '+1 (555) 234-5678',
      href: 'tel:+1 (555) 234-5678',
    });
    expect(
      validateNoteLinkUrl('/api/v1/workspaces/ws-1/storage/share?path=a.pdf', {
        workspaceId: 'ws-1',
      })
    ).toEqual({
      kind: 'valid',
      scheme: 'workspace-file',
      host: null,
      displayTarget: '/api/v1/workspaces/ws-1/storage/share?path=a.pdf',
      href: '/api/v1/workspaces/ws-1/storage/share?path=a.pdf',
    });
    expect(validateNoteLinkUrl('javascript:alert(1)')).toEqual({
      kind: 'invalid',
      address: 'javascript:alert(1)',
    });
    expect(validateNoteLinkUrl('data:text/html,hi')).toEqual({
      kind: 'invalid',
      address: 'data:text/html,hi',
    });
    expect(validateNoteLinkUrl('tel:*#06#')).toEqual({
      kind: 'invalid',
      address: 'tel:*#06#',
    });
    expect(validateNoteLinkUrl('https://user:pass@example.com')).toEqual({
      kind: 'invalid',
      address: 'https://user:pass@example.com',
    });
    expect(
      validateNoteLinkUrl('/api/v1/workspaces/ws-2/storage/share?path=a.pdf', {
        workspaceId: 'ws-1',
      })
    ).toEqual({
      kind: 'invalid',
      address: '/api/v1/workspaces/ws-2/storage/share?path=a.pdf',
    });
  });

  test('extractNoteExternalLinks and updateTipTapExternalLink count mention and hardBreak nodes as length 1', () => {
    const docWithMentionAndBreak: TipTapDocumentNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'See ' },
            {
              type: 'mention',
              attrs: {
                entityId: 't-1',
                entityType: 'task',
                displayName: 'Alpha',
                workspaceId: 'ws-1',
              },
            },
            { type: 'hardBreak' },
            {
              type: 'text',
              text: 'Spec',
              marks: [
                { type: 'link', attrs: { href: 'https://example.org/spec' } },
              ],
            },
          ],
        },
      ],
    };

    const links = extractNoteExternalLinks(docWithMentionAndBreak);
    expect(links).toHaveLength(1);
    // "See " (4) + mention (1) + hardBreak (1) = 6
    expect(links[0]?.start).toBe(6);

    const updated = updateTipTapExternalLink(
      docWithMentionAndBreak,
      { start: 6, length: 4, oldHref: 'https://example.org/spec' },
      { text: 'New Spec', href: 'https://tuturuuu.com/spec' }
    );
    expect(extractNoteExternalLinks(updated)[0]).toEqual(
      expect.objectContaining({
        start: 6,
        text: 'New Spec',
        href: 'https://tuturuuu.com/spec',
      })
    );
  });

  test('extractNoteExternalLinks skips unsafe schemes and updateTipTapExternalLink refuses unsafe URLs', () => {
    const doc: TipTapDocumentNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Safe',
              marks: [
                { type: 'link', attrs: { href: 'https://example.org/a' } },
              ],
            },
            {
              type: 'text',
              text: 'Bad',
              marks: [{ type: 'link', attrs: { href: 'javascript:evil()' } }],
            },
          ],
        },
      ],
    };

    const links = extractNoteExternalLinks(doc);
    expect(links).toHaveLength(1);
    expect(links[0]?.host).toBe('example.org');

    const refused = updateTipTapExternalLink(
      doc,
      {
        start: links[0]!.start,
        length: links[0]!.length,
        oldHref: links[0]!.href,
      },
      { text: 'Hack', href: 'javascript:evil()' }
    );
    expect(refused).toBe(doc);

    const updated = updateTipTapExternalLink(
      doc,
      {
        start: links[0]!.start,
        length: links[0]!.length,
        oldHref: links[0]!.href,
      },
      { text: 'Updated', href: 'https://tuturuuu.com/docs' }
    );
    const updatedLinks = extractNoteExternalLinks(updated);
    expect(updatedLinks[0]?.href).toBe('https://tuturuuu.com/docs');
    expect(updatedLinks[0]?.host).toBe('tuturuuu.com');
  });

  test('workspace mentions and link picker filter strictly to host-provided workspace items', () => {
    const hostOptions: readonly NoteLinkOption[] = [
      {
        id: 'meet-1',
        kind: 'meeting',
        title: 'Weekly Sync',
        url: 'https://tuturuuu.com/en/ws-1/meetings/meet-1',
        workspaceId: 'ws-1',
        canView: true,
      },
      {
        id: 'task-hidden',
        kind: 'task',
        title: 'Secret Task',
        url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/task-hidden',
        workspaceId: 'ws-1',
        canView: false,
      },
      {
        id: 'task-other-ws',
        kind: 'task',
        title: 'Other WS Task',
        url: 'https://tasks.tuturuuu.com/en/ws-2/tasks/task-other-ws',
        workspaceId: 'ws-2',
        canView: true,
      },
    ];

    expect(
      resolveHostWorkspaceLinks(hostOptions, {
        kind: 'task',
        query: '',
        workspaceId: 'ws-1',
      })
    ).toEqual([]);

    expect(
      extractNoteMentions(EDITABLE_RICH_NOTE, {
        workspaceId: 'ws-1',
        authorizedLinks: hostOptions,
      })
    ).toEqual([
      {
        id: 'meet-1',
        kind: 'meeting',
        workspaceId: 'ws-1',
        displayName: 'Weekly Sync',
      },
    ]);

    // When host passes empty authorized list, no workspace mentions appear.
    expect(
      extractNoteMentions(EDITABLE_RICH_NOTE, {
        workspaceId: 'ws-1',
        authorizedLinks: [],
      })
    ).toEqual([]);

    expect(buildNoteMentionAttrs(hostOptions[0]!, 'ws-1')).toEqual({
      entityId: 'meet-1',
      entityType: 'meeting',
      displayName: 'Weekly Sync',
      workspaceId: 'ws-1',
    });
  });
});
