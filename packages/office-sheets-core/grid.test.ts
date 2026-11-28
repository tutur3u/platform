import { describe, expect, it } from 'vitest';
import {
  AxisModel,
  MAX_COLUMN_INDEX,
  MAX_ROW_INDEX,
  SparseGrid,
  cellCount,
  clipRangeToViewport,
  columnRange,
  formatAddress,
  formatColumn,
  formatRange,
  intersectRanges,
  moveSelection,
  parseAddress,
  parseColumn,
  parseRange,
  rangeContainsCell,
  rectRange,
  rowRange,
  selectCell,
  selectionRange,
  viewportRange,
} from './grid.js';

const at = (column: number, row: number) => ({ column, row });
const view = (start: number, end: number, startOffset = 0, endOffset = 0) => ({
  start,
  end,
  startOffset,
  endOffset,
});
const columnsOf = (
  maxIndex: number,
  defaultSize: number,
  overrides?: { index: number; size: number }[]
) => new AxisModel({ axis: 'column', defaultSize, maxIndex, overrides });
const show = (range: NonNullable<ReturnType<typeof intersectRanges>>) =>
  formatRange(range);

describe('addresses', () => {
  it.each([
    [0, 'A'],
    [25, 'Z'],
    [26, 'AA'],
    [27, 'AB'],
    [51, 'AZ'],
    [52, 'BA'],
    [701, 'ZZ'],
    [702, 'AAA'],
    [16383, 'XFD'],
  ] as const)('column %i is %s', (index, label) => {
    expect(formatColumn(index)).toBe(label);
    expect(parseColumn(label)).toBe(index);
    expect(parseColumn(label.toLowerCase())).toBe(index);
  });

  it('round-trips the last safe column and Excel-sized rows', () => {
    expect(formatColumn(MAX_COLUMN_INDEX)).toBe('ZZZZZZZZZZZ');
    expect(parseColumn('ZZZZZZZZZZZ')).toBe(MAX_COLUMN_INDEX);
    expect(parseColumn('ZZZZZZZZZZZZ')).toBeNull();
    expect(parseAddress('A1')).toMatchObject({ column: 0, row: 0 });
    expect(parseAddress('A1048576')).toMatchObject({ column: 0, row: 1048575 });
    expect(formatAddress(at(0, MAX_ROW_INDEX))).toBe(`A${MAX_ROW_INDEX + 1}`);
    expect(parseAddress(`A${MAX_ROW_INDEX + 1}`)?.row).toBe(MAX_ROW_INDEX);
  });

  it('keeps absolute markers on addresses and drops them on ranges', () => {
    const parsed = parseAddress('$B$2');
    expect(parsed).toEqual({
      column: 1,
      row: 1,
      columnAbsolute: true,
      rowAbsolute: true,
    });
    expect(parsed && formatAddress(parsed, parsed)).toBe('$B$2');
    expect(parseRange('$B$2:$A$1') && show(parseRange('$B$2:$A$1')!)).toBe(
      'A1:B2'
    );
    expect(show(parseRange('aa1')!)).toBe('AA1');
    expect(show(parseRange('b:c')!)).toBe('B:C');
    expect(show(parseRange('$b:$c')!)).toBe('B:C');
    expect(show(parseRange('2:4')!)).toBe('2:4');
    expect(show(parseRange('$2:$4')!)).toBe('2:4');
    expect(show(parseRange('A1')!)).toBe('A1');
    expect(show(parseRange('A:A')!)).toBe('A:A');
    expect(show(parseRange('1:1')!)).toBe('1:1');
  });

  it('rejects malformed addresses', () => {
    for (const input of [
      '',
      'A',
      '1',
      'A0',
      'A01',
      'A:1',
      'A1:B',
      'A1:B2:C3',
      ' A1',
      'A1 ',
      'AAAAAAAAAAAA1',
      'A9007199254740992',
      'A9007199254740993',
    ]) {
      expect(parseAddress(input)).toBeNull();
      expect(parseRange(input)).toBeNull();
    }
    expect(parseRange(':')).toBeNull();
  });
});

describe('ranges', () => {
  const block = rectRange(at(0, 0), at(1, 1));

  it('normalizes corners and counts only finite rectangles', () => {
    expect(show(rectRange(at(2, 1), at(0, 0)))).toBe('A1:C2');
    expect(show(columnRange(2, 0))).toBe('A:C');
    expect(cellCount(rectRange(at(0, 0), at(1, 2)))).toBe(6);
    expect(cellCount(columnRange(0, 1))).toBeNull();
    expect(
      cellCount(rectRange(at(0, 0), at(MAX_COLUMN_INDEX, MAX_ROW_INDEX)))
    ).toBeNull();
    expect(cellCount({ columns: null, rows: null })).toBeNull();
  });

  it('intersects columns, rows, edges, and the unbounded sheet', () => {
    expect(show(intersectRanges(columnRange(1, 2), rowRange(2, 4))!)).toBe(
      'B3:C5'
    );
    expect(show(intersectRanges(columnRange(0, 2), columnRange(2, 4))!)).toBe(
      'C:C'
    );
    expect(intersectRanges(columnRange(0, 1), columnRange(3, 4))).toBeNull();
    expect(intersectRanges(block, rectRange(at(2, 0), at(3, 1)))).toBeNull();
    expect(show(intersectRanges(block, rectRange(at(1, 1), at(2, 2)))!)).toBe(
      'B2'
    );
    expect(show(intersectRanges({ columns: null, rows: null }, block)!)).toBe(
      'A1:B2'
    );
    expect(rangeContainsCell({ columns: null, rows: null }, at(4, 9))).toBe(
      true
    );
    expect(rangeContainsCell(block, at(1, 1))).toBe(true);
    expect(rangeContainsCell(block, at(2, 2))).toBe(false);
  });

  it('throws for a reversed span or the whole sheet', () => {
    expect(() =>
      formatRange({ columns: { start: 2, end: 0 }, rows: null })
    ).toThrow(RangeError);
    expect(() => formatRange({ columns: null, rows: null })).toThrow(
      /whole sheet/
    );
    expect(() => rectRange(at(-1, 0), at(0, 0))).toThrow(RangeError);
    expect(() => columnRange(1.5, 1)).toThrow(RangeError);
    expect(() =>
      formatRange({ columns: undefined, rows: null } as unknown as ReturnType<
        typeof columnRange
      >)
    ).toThrow(RangeError);
  });
});

describe('axis viewports', () => {
  const uniform = columnsOf(5, 10);

  it('uses half-open windows on a uniform axis', () => {
    expect(uniform.visibleSpan(0, 10)).toEqual(view(0, 1, 0, 10));
    expect(uniform.visibleSpan(9, 1)).toEqual(view(0, 1, 0, 10));
    expect(uniform.visibleSpan(10, 10)).toEqual(view(1, 2, 10, 20));
    expect(uniform.visibleSpan(9, 2)).toEqual(view(0, 2, 0, 20));
    expect(uniform.visibleSpan(9, 0)).toEqual(view(0, 0, 0, 0));
    expect(uniform.visibleSpan(60, 10)).toEqual(view(6, 6, 60, 60));
    expect(uniform.indexAt(uniform.sheetEnd - 1)).toBe(5);
    expect(() => uniform.indexAt(uniform.sheetEnd)).toThrow(RangeError);
    expect(uniform.visibleSpan(35, 3)).toEqual(view(3, 4, 30, 40));
  });

  it('honors unsorted overrides and a one-pixel track', () => {
    const ragged = columnsOf(3, 10, [
      { index: 2, size: 4 },
      { index: 0, size: 3 },
    ]);
    expect(ragged.sheetEnd).toBe(27);
    expect([0, 1, 2, 3].map((index) => ragged.offset(index))).toEqual([
      0, 3, 13, 17,
    ]);
    expect(ragged.size(0)).toBe(3);
    expect(ragged.size(2)).toBe(4);
    expect(ragged.indexAt(2)).toBe(0);
    expect(ragged.indexAt(3)).toBe(1);
    expect(ragged.indexAt(16)).toBe(2);
    expect(ragged.indexAt(17)).toBe(3);
    expect(ragged.visibleSpan(13, 4)).toEqual(view(2, 3, 13, 17));
    const gap = columnsOf(3, 10, [{ index: 1, size: 1 }]);
    expect([0, 1, 2, 3].map((index) => gap.offset(index))).toEqual([
      0, 10, 11, 21,
    ]);
    expect(gap.sheetEnd).toBe(31);
    expect(gap.visibleSpan(10, 1)).toEqual(view(1, 2, 10, 11));
  });

  it('clips a one-track sheet and rejects a bad axis', () => {
    const only = columnsOf(0, 8);
    expect(only.visibleSpan(0, 100)).toEqual(view(0, 1, 0, 8));
    expect(only.visibleSpan(0, 4)).toEqual(view(0, 1, 0, 8));
    expect(only.visibleSpan(8, 1)).toEqual(view(1, 1, 8, 8));
    expect(only.visibleSpan(0, 0)).toEqual(view(0, 0, 0, 0));
    expect(() => columnsOf(1, Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
    expect(() => columnsOf(3, 0)).toThrow(RangeError);
    expect(() =>
      columnsOf(3, 10, [
        { index: 1, size: 2 },
        { index: 1, size: 3 },
      ])
    ).toThrow(RangeError);
    expect(() => columnsOf(3, 10, [{ index: 4, size: 2 }])).toThrow(RangeError);
    expect(() => uniform.visibleSpan(-1, 1)).toThrow(RangeError);
    const rows = new AxisModel({
      axis: 'row',
      defaultSize: 1,
      maxIndex: MAX_COLUMN_INDEX + 1,
    });
    expect(rows.sheetEnd).toBe(MAX_COLUMN_INDEX + 2);
    expect(
      () =>
        new AxisModel({
          axis: 'column',
          defaultSize: 1,
          maxIndex: MAX_COLUMN_INDEX + 1,
        })
    ).toThrow(RangeError);
  });
});

describe('selection', () => {
  it('clamps movement at the domain edges', () => {
    const origin = selectCell(at(0, 0));
    expect(moveSelection(origin, -1, -1, false)).toEqual(origin);
    const extended = moveSelection(origin, 2, 1, true);
    expect(extended).toEqual({ anchor: at(0, 0), focus: at(2, 1) });
    expect(show(selectionRange(extended))).toBe('A1:C2');
    expect(moveSelection(extended, -100, 0, false)).toEqual(
      selectCell(at(0, 1))
    );
    const edge = selectCell(at(MAX_COLUMN_INDEX - 1, MAX_ROW_INDEX));
    expect(moveSelection(edge, 5, 5, true)).toEqual({
      anchor: at(MAX_COLUMN_INDEX - 1, MAX_ROW_INDEX),
      focus: at(MAX_COLUMN_INDEX, MAX_ROW_INDEX),
    });
  });

  it('clips a selection and header ranges to the visible window', () => {
    const block = selectionRange(
      moveSelection(selectCell(at(0, 0)), 2, 2, true)
    );
    expect(show(block)).toBe('A1:C3');
    expect(show(clipRangeToViewport(block, view(2, 4), view(0, 2))!)).toBe(
      'C1:C2'
    );
    expect(show(clipRangeToViewport(block, view(0, 2), view(0, 2))!)).toBe(
      'A1:B2'
    );
    const lone = rectRange(at(2, 0), at(2, 0));
    expect(clipRangeToViewport(lone, view(0, 2), view(0, 1))).toBeNull();
    expect(show(clipRangeToViewport(lone, view(2, 3), view(0, 1))!)).toBe('C1');
    expect(
      show(clipRangeToViewport(columnRange(1, 2), view(0, 4), view(10, 12))!)
    ).toBe('B11:C12');
    expect(
      clipRangeToViewport(columnRange(25, 25), view(0, 3), view(0, 1))
    ).toBeNull();
    expect(viewportRange(view(0, 0), view(0, 2))).toBeNull();
    expect(() => viewportRange(view(2, 1), view(0, 1))).toThrow(RangeError);
  });
});

describe('sparse cells', () => {
  it('tracks occupancy, order, and a shrinking used range', () => {
    const grid = new SparseGrid<string>();
    expect(grid.usedRange()).toBeNull();
    grid.set(at(4, 3), 'e');
    expect(show(grid.usedRange()!)).toBe('E4');
    grid.set(at(4, 3), 'E');
    expect(grid.size).toBe(1);
    expect(grid.get(at(4, 3))).toBe('E');
    grid.set(at(0, 0), 'a');
    grid.set(at(4, 0), 'b');
    grid.set(at(2, 2), 'c');
    grid.set(at(4, 4), 'd');
    expect(grid.size).toBe(5);
    expect(show(grid.usedRange()!)).toBe('A1:E5');
    expect(grid.delete(at(2, 2))).toBe(true);
    expect(show(grid.usedRange()!)).toBe('A1:E5');
    expect(grid.delete(at(0, 0))).toBe(true);
    expect(grid.delete(at(9, 9))).toBe(false);
    expect(grid.get(at(1, 1))).toBeUndefined();
    grid.delete(at(4, 3));
    grid.delete(at(4, 0));
    grid.delete(at(4, 4));
    expect(grid.size).toBe(0);
    expect(grid.usedRange()).toBeNull();
    expect(() => grid.set(at(0, 0), undefined as unknown as string)).toThrow(
      RangeError
    );
  });

  it('yields occupied cells in row then column order', () => {
    const grid = new SparseGrid<string>();
    grid.set(at(3, 4), 'a');
    grid.set(at(0, 4), 'b');
    grid.set(at(1, 2), 'c');
    expect([...grid.cellsIn(grid.usedRange()!)]).toEqual([
      { column: 1, row: 2, value: 'c' },
      { column: 0, row: 4, value: 'b' },
      { column: 3, row: 4, value: 'a' },
    ]);
    const window = viewportRange(view(0, 2), view(0, 2));
    const sheet = new SparseGrid<string>();
    sheet.set(at(0, 0), 'in');
    sheet.set(at(1, 5), 'below');
    sheet.set(at(10, 1), 'right');
    expect([...sheet.cellsIn(window!)]).toEqual([
      { column: 0, row: 0, value: 'in' },
    ]);
  });

  it('scans occupied keys across a domain-sized row span', () => {
    const grid = new SparseGrid<string>();
    grid.set(at(0, 0), 'origin');
    grid.set(at(2, 0), 'mid');
    grid.set(at(4, 0), 'far-col');
    grid.set(at(1, MAX_ROW_INDEX), 'bottom');
    grid.set(at(MAX_COLUMN_INDEX, 2), 'edge');
    expect(
      [...grid.cellsIn(columnRange(0, 1))].map((cell) => cell.value)
    ).toEqual(['origin', 'bottom']);
    const wide = rectRange(at(0, 0), at(1, MAX_ROW_INDEX));
    expect([...grid.cellsIn(wide)].map((cell) => cell.value)).toEqual([
      'origin',
      'bottom',
    ]);
    expect(
      [...grid.cellsIn(columnRange(1, 3))].map((cell) => cell.value)
    ).toEqual(['mid', 'bottom']);
  });
});
