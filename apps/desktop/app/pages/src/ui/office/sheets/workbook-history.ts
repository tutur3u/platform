import type { CellAddress } from './core/grid.ts';
import type { SheetsWorkbook } from './workbook-model.ts';

/** Where a change was made, so that undoing it shows the same cells. */
export interface SheetsPlace {
  readonly sheetId: string;
  readonly selection: {
    readonly anchor: CellAddress;
    readonly focus: CellAddress;
  };
}
interface Step {
  readonly workbook: SheetsWorkbook;
  readonly place: SheetsPlace;
}
/** The states before and after the one on the screen, each with the nearest last. */
export interface SheetsHistory {
  readonly past: readonly Step[];
  readonly future: readonly Step[];
}
export const NO_HISTORY: SheetsHistory = { past: [], future: [] };

export const MOST_STEPS = 100;
/** Every change of a sheet copies its cells, so large sheets get fewer steps. */
export const MOST_CELLS = 2_000_000;

/** Counted once for each state of a sheet, because every change asks for all steps. */
const counts = new WeakMap<object, number>();
function countOf(cells: object): number {
  const count = counts.get(cells) ?? Object.keys(cells).length;
  counts.set(cells, count);
  return count;
}
const cellsOf = ({ sheets }: SheetsWorkbook) =>
  sheets.reduce((sum, { cells }) => sum + countOf(cells), 0);

/** Without the oldest steps, once there are too many. The last one always stays. */
function trimmed(past: readonly Step[]): readonly Step[] {
  let from = past.length - 1;
  let cells = cellsOf(past[from]!.workbook);
  while (from > 0 && past.length - from < MOST_STEPS) {
    cells += cellsOf(past[from - 1]!.workbook);
    if (cells > MOST_CELLS) break;
    from -= 1;
  }
  return past.slice(from);
}

/** After a change of `workbook` at `place`. What was undone before can't be done again then. */
export const recorded = (
  { past }: SheetsHistory,
  workbook: SheetsWorkbook,
  place: SheetsPlace
): SheetsHistory => ({
  past: trimmed([...past, { workbook, place }]),
  future: [],
});

const idsOf = ({ sheets }: SheetsWorkbook) =>
  sheets.map(({ id }) => id).join('\n');

/** One step back or forward from `present`. Null if there is none. */
export function stepped(
  { past, future }: SheetsHistory,
  present: SheetsWorkbook,
  direction: 'undo' | 'redo'
): {
  history: SheetsHistory;
  workbook: SheetsWorkbook;
  place: SheetsPlace;
} | null {
  const isUndo = direction === 'undo';
  const from = isUndo ? past : future;
  const step = from.at(-1);
  if (!step) return null;
  const { workbook, place } = step;
  const rest = from.slice(0, -1);
  const other = [...(isUndo ? future : past), { workbook: present, place }];
  return {
    history: isUndo
      ? { past: rest, future: other }
      : { past: other, future: rest },
    // A sheet that comes or goes decides itself what is open. Otherwise the sheet that changed is shown.
    workbook:
      idsOf(workbook) === idsOf(present)
        ? { ...workbook, activeSheetId: place.sheetId }
        : workbook,
    place,
  };
}
