import { SHEET_LIMITS, type SheetContentV1 } from './editTypes';
import {
  CIRCULAR_REFERENCE_ERROR,
  DIVISION_BY_ZERO_ERROR,
  VALUE_ERROR,
  createSheetFormulaEngine,
  isCanonicalSheetNumber,
  parseSheetFormula,
} from './sheetFormulaEngine';
import { webCalculatesWorkbook } from './sheetFormulaPolicy';
import {
  ORIGIN_CELL,
  addWorksheet,
  buildSheetSavePayload,
  createEmptyWorkbook,
  createEmptyWorksheet,
  createSheetId,
  hasSheetEditorSchema,
  parseCanonicalSheetKey,
  parseSheetWorkbookContent,
  serializeSheetWorkbook,
  setActiveWorksheet,
  setWorkbookCellSource,
  validateCellEdit,
} from './sheetWorkbookModel';

function makeRichContent(): SheetContentV1 {
  return {
    activeSheetId: 's1',
    theme: { accent: 'blue', gridlines: true },
    namedRanges: [{ name: 'Q1', ref: 'Budget!B2:B3' }],
    charts: [{ id: 'chart-1', type: 'bar', range: 'A1:C4' }],
    sheets: [
      {
        id: 's1',
        name: 'Budget',
        columnCount: 26,
        rowCount: 100,
        cells: {
          A1: 'Item',
          B1: 'Q1',
          A2: 'Hosting',
          B2: '1200',
          B3: '800',
          B4: '=SUM(B2:B3)',
          D1: '=not a formula',
        },
        literals: { D1: true },
        columnWidths: { A: 180, B: 120 },
        rowHeights: { '1': 36 },
        mergedCells: ['A10:C10'],
        formats: { B2: { bold: true, numberFormat: '#,##0.00' } },
        charts: [{ id: 'sheet-chart', kind: 'line' }],
        frozenRows: 1,
      },
      {
        id: 's2',
        name: 'Notes',
        columnCount: 10,
        rowCount: 50,
        cells: { A1: 'Keep untouched tab' },
        customTabMeta: { color: 'teal' },
      },
    ],
  };
}

describe('sheetWorkbookModel — lossless round-trip and strict validation', () => {
  it('round-trips open -> change one cell -> save while preserving all unknown fields, formats, merges, widths, charts, literals, and other tabs', () => {
    const original = JSON.parse(
      JSON.stringify(makeRichContent())
    ) as SheetContentV1;
    const workbook = parseSheetWorkbookContent(original, () =>
      createEmptyWorkbook('fallback', 'Sheet 1')
    );
    expect(workbook).not.toBeNull();

    const updated = setWorkbookCellSource(
      workbook!,
      's1',
      { column: 1, row: 1 }, // B2
      '1500'
    );
    expect(updated.changed).toBe(true);
    expect(updated.rejection).toBeNull();

    const payload = buildSheetSavePayload(updated.workbook, 7);
    expect(Object.keys(payload).sort()).toEqual([
      'base_revision',
      'checkpoint',
      'content',
      'content_schema_version',
    ]);
    expect(payload.content_schema_version).toBe(1);
    expect(payload.base_revision).toBe(7);
    expect(payload.checkpoint).toBe(true);

    const expected = JSON.parse(JSON.stringify(original)) as Record<
      string,
      unknown
    >;
    const expectedSheets = expected['sheets'] as Array<Record<string, unknown>>;
    (expectedSheets[0]!['cells'] as Record<string, string>)['B2'] = '1500';
    expect(payload.content).toEqual(expected);
  });

  it('keeps typed text verbatim: formulas as raw text, long numbers, leading zeros, and unguessed comma/dot', () => {
    const base = createEmptyWorkbook('s1', 'Sheet 1');
    const samples: ReadonlyArray<readonly [number, string]> = [
      [0, '=SUM(A1:A2)'],
      [1, '=alert(1)'],
      [2, '1234567890123456789012345'],
      [3, '007'],
      [4, '100,50'],
      [5, '100.50'],
      [6, '  spaced text  '],
    ];

    let book = base;
    for (const [row, raw] of samples) {
      const res = setWorkbookCellSource(book, 's1', { column: 0, row }, raw);
      expect(res.changed).toBe(true);
      book = res.workbook;
    }

    const serialized = serializeSheetWorkbook(book);
    const cells = serialized.sheets[0]!.cells;
    expect(cells['A1']).toBe('=SUM(A1:A2)');
    expect(cells['A2']).toBe('=alert(1)');
    expect(cells['A3']).toBe('1234567890123456789012345');
    expect(cells['A4']).toBe('007');
    expect(cells['A5']).toBe('100,50');
    expect(cells['A6']).toBe('100.50');
    expect(cells['A7']).toBe('  spaced text  ');

    // Display engine never alters digits or guesses comma/dot and never runs JS.
    const engine = createSheetFormulaEngine(book);
    expect(engine.display(book.sheets[0]!, { column: 0, row: 1 })).toEqual({
      kind: 'unsupported',
      text: '=alert(1)',
    });
    expect(engine.display(book.sheets[0]!, { column: 0, row: 2 })).toEqual({
      kind: 'text',
      text: '1234567890123456789012345',
    });
    expect(engine.display(book.sheets[0]!, { column: 0, row: 3 })).toEqual({
      kind: 'text',
      text: '007',
    });
    expect(engine.display(book.sheets[0]!, { column: 0, row: 4 })).toEqual({
      kind: 'text',
      text: '100,50',
    });
    expect(engine.display(book.sheets[0]!, { column: 0, row: 5 })).toEqual({
      kind: 'text',
      text: '100.50',
    });
  });

  it('treats unchanged cell writes as no-ops and drops literal marks only on changed cells', () => {
    const workbook = parseSheetWorkbookContent(
      {
        activeSheetId: 's1',
        sheets: [
          {
            id: 's1',
            name: 'Sheet 1',
            columnCount: 5,
            rowCount: 5,
            cells: { A1: '=x', A2: '=y', B1: 'keep' },
            literals: { A1: true, A2: true },
          },
        ],
      },
      () => createEmptyWorkbook('new', 'Sheet 1')
    )!;

    const same = setWorkbookCellSource(
      workbook,
      's1',
      { column: 1, row: 0 },
      'keep'
    );
    expect(same.changed).toBe(false);
    expect(same.workbook).toBe(workbook);

    const edited = setWorkbookCellSource(workbook, 's1', ORIGIN_CELL, '=1+1');
    expect(edited.changed).toBe(true);
    expect(edited.workbook.sheets[0]!.literals).toEqual({ A2: true });

    const cleared = setWorkbookCellSource(
      edited.workbook,
      's1',
      { column: 0, row: 1 },
      ''
    );
    expect(cleared.workbook.sheets[0]!.cells['A2']).toBeUndefined();
    expect(cleared.workbook.sheets[0]!.literals).toBeNull();
    expect(
      serializeSheetWorkbook(cleared.workbook).sheets[0]
    ).not.toHaveProperty('literals');
  });

  it('initializes null content with 26x1000 default sheet and enforces schema + strict parser rejections', () => {
    expect(
      hasSheetEditorSchema({
        contentSchema: '',
        contentSchemaVersion: 0,
        content: null,
      })
    ).toBe(true);
    expect(
      hasSheetEditorSchema({
        contentSchema: '',
        contentSchemaVersion: 0,
        content: {},
      })
    ).toBe(false);
    expect(
      hasSheetEditorSchema({
        contentSchema: 'sheet',
        contentSchemaVersion: 1,
        content: {},
      })
    ).toBe(true);
    expect(
      hasSheetEditorSchema({
        contentSchema: 'sheet',
        contentSchemaVersion: 2,
        content: {},
      })
    ).toBe(false);

    const empty = parseSheetWorkbookContent(null, () =>
      createEmptyWorkbook('init-1', 'Sheet 1')
    )!;
    expect(empty.sheets).toHaveLength(1);
    expect(empty.sheets[0]!.columnCount).toBe(26);
    expect(empty.sheets[0]!.rowCount).toBe(1000);

    const invalidInputs: unknown[] = [
      'not-an-object',
      { activeSheetId: 's1', sheets: [] },
      {
        activeSheetId: 'missing',
        sheets: [
          { id: 's1', name: 'S', columnCount: 2, rowCount: 2, cells: {} },
        ],
      },
      {
        activeSheetId: 's1',
        sheets: [
          { id: 's1', name: 'S', columnCount: 257, rowCount: 2, cells: {} },
        ],
      },
      {
        activeSheetId: 's1',
        sheets: [
          { id: 's1', name: 'S', columnCount: 2, rowCount: 100001, cells: {} },
        ],
      },
      {
        activeSheetId: 's1',
        sheets: [
          {
            id: 's1',
            name: 'S',
            columnCount: 2,
            rowCount: 2,
            cells: { a1: '1' },
          },
        ],
      },
      {
        activeSheetId: 's1',
        sheets: [
          {
            id: 's1',
            name: 'S',
            columnCount: 2,
            rowCount: 2,
            cells: { C1: '1' },
          },
        ],
      },
      {
        activeSheetId: 's1',
        sheets: [
          {
            id: 's1',
            name: 'S',
            columnCount: 2,
            rowCount: 2,
            cells: { A1: 'x'.repeat(SHEET_LIMITS.maxCellChars + 1) },
          },
        ],
      },
      {
        activeSheetId: 's1',
        sheets: [
          {
            id: 's1',
            name: 'S',
            columnCount: 2,
            rowCount: 2,
            cells: { A1: '=1' },
            literals: { B1: true },
          },
        ],
      },
    ];

    for (const candidate of invalidInputs) {
      expect(
        parseSheetWorkbookContent(candidate, () =>
          createEmptyWorkbook('x', 'S')
        )
      ).toBeNull();
    }
  });

  it('enforces server limits for cell length, grid bounds, and max 32 worksheets', () => {
    const base = parseSheetWorkbookContent(
      {
        activeSheetId: 's1',
        sheets: [
          { id: 's1', name: 'S1', columnCount: 3, rowCount: 3, cells: {} },
        ],
      },
      () => createEmptyWorkbook('x', 'S1')
    )!;

    const tooLong = setWorkbookCellSource(
      base,
      's1',
      ORIGIN_CELL,
      'a'.repeat(SHEET_LIMITS.maxCellChars + 1)
    );
    expect(tooLong.changed).toBe(false);
    expect(tooLong.rejection?.kind).toBe('cell-too-long');

    const outOfBounds = validateCellEdit(
      base,
      's1',
      { column: 3, row: 0 },
      '1'
    );
    expect(outOfBounds?.kind).toBe('out-of-bounds');

    let full = base;
    for (let i = 2; i <= 35; i += 1) {
      full = addWorksheet(
        full,
        createEmptyWorksheet(`s${i}`, `Sheet ${i}`)
      ).workbook;
    }
    expect(full.sheets).toHaveLength(SHEET_LIMITS.maxSheets);
    const overLimit = addWorksheet(full, createEmptyWorksheet('s99', 'Extra'));
    expect(overLimit.added).toBe(false);
    expect(overLimit.rejection?.kind).toBe('max-sheets');

    const switched = setActiveWorksheet(full, 's1');
    expect(switched.activeSheetId).toBe('s1');
  });

  it('evaluates safe mobile formulas, cycles, errors, and workbook-wide web parity cutoff', () => {
    const book = parseSheetWorkbookContent(
      {
        activeSheetId: 's1',
        sheets: [
          {
            id: 's1',
            name: 'Sheet 1',
            columnCount: 10,
            rowCount: 10,
            cells: {
              A1: '10',
              A2: '5',
              A3: '=SUM(A1:A2)',
              A4: '=1/0',
              A5: '=A5',
              A6: '="apples"+1',
              A7: '=IF(A1,1,0)',
            },
          },
        ],
      },
      () => createEmptyWorkbook('x', 'S1')
    )!;

    expect(webCalculatesWorkbook(book)).toBe(true);
    const engine = createSheetFormulaEngine(book);
    const sheet = book.sheets[0]!;
    expect(engine.display(sheet, parseCanonicalSheetKey('A3')!)).toEqual({
      kind: 'number',
      text: '15',
    });
    expect(engine.display(sheet, parseCanonicalSheetKey('A4')!)).toEqual({
      kind: 'error',
      text: DIVISION_BY_ZERO_ERROR,
    });
    expect(engine.display(sheet, parseCanonicalSheetKey('A5')!)).toEqual({
      kind: 'error',
      text: CIRCULAR_REFERENCE_ERROR,
    });
    expect(engine.display(sheet, parseCanonicalSheetKey('A6')!)).toEqual({
      kind: 'error',
      text: VALUE_ERROR,
    });
    expect(engine.display(sheet, parseCanonicalSheetKey('A7')!)).toEqual({
      kind: 'unsupported',
      text: '=IF(A1,1,0)',
    });

    // Adding an unlisted function disables calculation for the entire workbook.
    const withVlookup = setWorkbookCellSource(
      book,
      's1',
      { column: 1, row: 0 },
      '=VLOOKUP(1,A1:A2,1,0)'
    ).workbook;
    expect(webCalculatesWorkbook(withVlookup)).toBe(false);
    const disabledEngine = createSheetFormulaEngine(withVlookup);
    expect(
      disabledEngine.display(
        withVlookup.sheets[0]!,
        parseCanonicalSheetKey('A3')!
      )
    ).toEqual({
      kind: 'unsupported',
      text: '=SUM(A1:A2)',
    });

    expect(parseSheetFormula('=constructor()')).toBeNull();
    expect(isCanonicalSheetNumber('42')).toBe(true);
    expect(isCanonicalSheetNumber('007')).toBe(false);
    expect(createSheetId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
  });

  it.each([1024, 15000])(
    'respects the web calculation budget for MIN and MAX over %i rows',
    (rows) => {
      const cells: Record<string, string> = {};
      for (let row = 1; row <= rows; row += 1) cells[`A${row}`] = String(row);
      // Exercise 65,536 references at the policy boundary in a valid workbook.
      const ranges = Array(rows === 1024 ? 32 : 4)
        .fill(`A1:A${rows}`)
        .join(', ');
      cells.B1 = `=MIN(${ranges})`;
      cells.B2 = `=MAX(${ranges})`;
      const book = parseSheetWorkbookContent(
        {
          activeSheetId: 's1',
          sheets: [
            { id: 's1', name: 'Big', columnCount: 4, rowCount: rows, cells },
          ],
        },
        () => createEmptyWorkbook('x', 'S1')
      )!;
      const engine = createSheetFormulaEngine(book);
      const sheet = book.sheets[0]!;
      expect(webCalculatesWorkbook(book)).toBe(rows === 1024);
      for (const [key, text] of [
        ['B1', '1'],
        ['B2', String(rows)],
      ] as const) {
        expect(engine.display(sheet, parseCanonicalSheetKey(key)!)).toEqual(
          rows === 1024
            ? { kind: 'number', text }
            : { kind: 'unsupported', text: cells[key] }
        );
      }
    }
  );

  it('preserves own __proto__, constructor, and prototype keys as plain data on workbook and worksheet copies', () => {
    const raw = JSON.parse(
      '{"activeSheetId":"s1","__proto__":{"polluted":true},"constructor":"wb-c","prototype":"wb-p","sheets":[{"id":"s1","name":"S1","columnCount":4,"rowCount":4,"cells":{"A1":"1"},"__proto__":{"sheetPolluted":true},"constructor":"sh-c","prototype":"sh-p"}]}'
    ) as unknown;

    const parsed = parseSheetWorkbookContent(raw, () =>
      createEmptyWorkbook('x', 'S1')
    )!;
    const out = serializeSheetWorkbook(parsed) as Record<string, unknown>;
    const outSheet = (out['sheets'] as Array<Record<string, unknown>>)[0]!;

    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(out, '__proto__')?.value).toEqual({
      polluted: true,
    });
    expect(out['constructor']).toBe('wb-c');
    expect(out['prototype']).toBe('wb-p');

    expect(Object.getPrototypeOf(outSheet)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(outSheet, '__proto__')).toBe(
      true
    );
    expect(
      Object.getOwnPropertyDescriptor(outSheet, '__proto__')?.value
    ).toEqual({ sheetPolluted: true });
    expect(outSheet['constructor']).toBe('sh-c');
    expect(outSheet['prototype']).toBe('sh-p');
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
    expect(({} as { sheetPolluted?: unknown }).sheetPolluted).toBeUndefined();
  });
});
