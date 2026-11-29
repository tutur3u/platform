import { describe, expect, it, vi } from 'vitest';
import { createOfficeRevisionSaver } from '@/lib/office/revision-save';
import {
  acknowledgedRevision,
  hasEditorSchema,
  isSavableRevision,
  OfficeRevisionConflictError,
  parseSheetContent,
  parseSlidesContent,
  serializeSheetContent,
} from './office-content';

const empty = () => ({
  sheets: [
    { id: 's1', name: 'Sheet 1', columnCount: 26, rowCount: 1000, cells: {} },
  ],
  activeSheetId: 's1',
});

describe('Office editor content', () => {
  it('reads slides markdown and starts new decks empty', () => {
    expect(parseSlidesContent({ markdown: '# Hi' })).toBe('# Hi');
    expect(parseSlidesContent(null)).toBe('');
    expect(parseSlidesContent({ markdown: 3 })).toBeNull();
    expect(parseSlidesContent('# Hi')).toBeNull();
  });

  it('round-trips a stored workbook', () => {
    const workbook = {
      sheets: [
        {
          id: 's1',
          name: 'Data',
          columnCount: 4,
          rowCount: 10,
          cells: { A1: '=SUM(B1:B2)', D10: 'x' },
          literals: { D10: true as const },
        },
      ],
      activeSheetId: 's1',
    };
    expect(parseSheetContent(serializeSheetContent(workbook), empty)).toEqual(
      workbook
    );
    expect(parseSheetContent(null, empty)).toEqual(empty());
  });

  it.each([
    ['cell outside the sheet', { E1: 'x' }],
    ['non-canonical address', { a1: 'x' }],
    ['non-string source', { A1: 1 }],
  ])('rejects a workbook with a %s', (_label, cells) => {
    const content = {
      sheets: [{ id: 's1', name: 'S', columnCount: 4, rowCount: 4, cells }],
      activeSheetId: 's1',
    };
    expect(parseSheetContent(content, empty)).toBeNull();
  });

  it('rejects duplicate sheets, unknown active ids, stray literals', () => {
    const sheet = {
      id: 's1',
      name: 'S',
      columnCount: 1,
      rowCount: 1,
      cells: {},
    };
    expect(
      parseSheetContent({ sheets: [sheet, sheet], activeSheetId: 's1' }, empty)
    ).toBeNull();
    expect(
      parseSheetContent({ sheets: [sheet], activeSheetId: 's2' }, empty)
    ).toBeNull();
    expect(
      parseSheetContent(
        {
          sheets: [{ ...sheet, literals: { constructor: true } }],
          activeSheetId: 's1',
        },
        empty
      )
    ).toBeNull();
  });

  it('maps a conflict to an error that keeps the base revision', async () => {
    const write = vi
      .fn()
      .mockResolvedValueOnce({ current_revision: 9 })
      .mockResolvedValueOnce({ revision: 10 });
    const save = createOfficeRevisionSaver({
      revision: 4,
      schemaVersion: 1,
      transport: {
        write: async (input) => acknowledgedRevision(await write(input)),
      },
    });

    await expect(save({ markdown: 'draft' })).rejects.toEqual(
      new OfficeRevisionConflictError(9)
    );
    await save({ markdown: 'draft' });
    expect(write.mock.calls.map(([input]) => input.base_revision)).toEqual([
      4, 4,
    ]);
  });
});

describe('Office editor schema guard', () => {
  it('opens matching or empty items and leaves newer schemas unopened', () => {
    const item: Parameters<typeof hasEditorSchema>[0] = {
      content: null,
      content_schema: null,
      content_schema_version: 1,
    };
    expect(hasEditorSchema(item, 'slides')).toBe(true);
    expect(
      hasEditorSchema({ ...item, content: { markdown: '' } }, 'slides')
    ).toBe(false);
    expect(
      hasEditorSchema({ ...item, content_schema: 'slides' }, 'slides')
    ).toBe(true);
    expect(
      hasEditorSchema(
        { ...item, content_schema: 'slides', content_schema_version: 2 },
        'slides'
      )
    ).toBe(false);
    expect(
      hasEditorSchema({ ...item, content_schema: 'sheet' }, 'slides')
    ).toBe(false);
    expect(isSavableRevision(1)).toBe(true);
    expect(isSavableRevision(0)).toBe(false);
  });
});
