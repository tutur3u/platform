import {
  createWorksheet,
  type SheetsWorkbook,
} from './sheets/workbook-model.ts';

/** The form of all three contents. A higher number was written by a newer app. */
export const FORMAT = 1;
export type Opened<Content> =
  | { is: 'good'; content: Content }
  | { is: 'newer' | 'broken' | 'locked' };

function open<Content>(
  text: string,
  read: (root: Record<string, unknown>) => Content | null
): Opened<Content> {
  try {
    const root: unknown = JSON.parse(text);
    if (typeof root !== 'object' || root === null) return { is: 'broken' };
    const { format } = root as { format?: unknown };
    if (typeof format === 'number' && format > FORMAT) return { is: 'newer' };
    const content =
      format === FORMAT ? read(root as Record<string, unknown>) : null;
    return content === null ? { is: 'broken' } : { is: 'good', content };
  } catch {
    return { is: 'broken' };
  }
}

/** A text as the store keeps it: one kind of line break, and nothing that can't be seen or written. */
export const asKept = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .toWellFormed();

/** The store has checked every sheet and cell already. */
export const openSheets = (text: string) =>
  open<SheetsWorkbook>(text, ({ sheets, activeSheetId }) =>
    Array.isArray(sheets) &&
    sheets.length > 0 &&
    typeof activeSheetId === 'string'
      ? { sheets, activeSheetId }
      : null
  );
export const writeSheets = ({ sheets, activeSheetId }: SheetsWorkbook) =>
  JSON.stringify({ format: FORMAT, sheets, activeSheetId });
export function newSheets(name: string): SheetsWorkbook {
  const sheet = createWorksheet(crypto.randomUUID(), name);
  return { sheets: [sheet], activeSheetId: sheet.id };
}
/** Looking at another sheet is no change to save. */
export const sameSheets = (a: SheetsWorkbook, b: SheetsWorkbook) =>
  a.sheets === b.sheets;
export const sheetsMark = ({ sheets }: SheetsWorkbook) =>
  JSON.stringify(sheets, (_, value: unknown) =>
    typeof value === 'string' ? asKept(value) : value
  );
export const areSheetsBlank = ({ sheets }: SheetsWorkbook) =>
  sheets.length === 1 && Object.keys(sheets[0]?.cells ?? {}).length === 0;

export const openSlides = (text: string) =>
  open<string>(text, ({ markdown }) =>
    typeof markdown === 'string' ? markdown : null
  );
export const writeSlides = (markdown: string) =>
  JSON.stringify({ format: FORMAT, markdown });

/** What this app needs to know of an element; the rest belongs to the editor. */
export interface BoardElement {
  readonly id: string;
  readonly type: string;
  readonly versionNonce: number;
  readonly isDeleted: boolean;
}
export interface Board {
  readonly elements: readonly BoardElement[];
  readonly background: string;
  readonly grid: number | null;
  /** Differs as soon as anything on the board does. */
  readonly mark: string;
}

/** The editor changes its elements in place, so two states can only be told apart by what is written down here. */
export function boardMark(
  elements: readonly BoardElement[],
  background: string,
  grid: number | null
): string {
  let [low, high] = [5381, 52711];
  for (const { versionNonce, isDeleted } of elements) {
    if (isDeleted) continue;
    low = (Math.imul(low, 33) ^ versionNonce) | 0;
    high = (Math.imul(high, 31) + versionNonce) | 0;
  }
  return `${low}.${high}.${background}.${grid}`;
}
/** A copy that stays as it is, without what was erased. */
export function takeBoard(
  elements: readonly BoardElement[],
  background: string,
  grid: number | null
): Board {
  const kept = elements
    .filter(({ isDeleted }) => !isDeleted)
    .map((element) => ({ ...element }));
  return {
    elements: kept,
    background,
    grid,
    mark: boardMark(kept, background, grid),
  };
}

export const WHITE = '#ffffff';
export const openBoard = (text: string) =>
  open<Board>(text, ({ elements, appState }) => {
    if (!Array.isArray(elements)) return null;
    const { viewBackgroundColor, gridSize } = (appState ?? {}) as {
      viewBackgroundColor?: unknown;
      gridSize?: unknown;
    };
    return takeBoard(
      elements,
      typeof viewBackgroundColor === 'string' ? viewBackgroundColor : WHITE,
      typeof gridSize === 'number' ? gridSize : null
    );
  });
export const writeBoard = ({ elements, background, grid }: Board) =>
  JSON.stringify({
    format: FORMAT,
    elements,
    appState: { viewBackgroundColor: background, gridSize: grid },
  });
export const isBoardBlank = ({ elements }: Board) => elements.length === 0;

/** A link on a board as the app may open it. The store keeps every text, so anything but a web page ends here. */
export function webLink(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  const address = /^[a-z][a-z\d+.-]*:/i.test(link.trim())
    ? link.trim()
    : `https://${link.trim()}`;
  if (!URL.canParse(address)) return null;
  const { protocol, href } = new URL(address);
  return protocol === 'https:' || protocol === 'http:' ? href : null;
}
