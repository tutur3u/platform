import { hasForm, isObject, keep, readObject } from './plain-json.ts';

/**
 * A whiteboard as in the web app: the elements of Excalidraw, the colour
 * behind them and the grid. The app looks at the frame of each element only;
 * a kind it doesn't know stays, because a newer editor may have drawn it.
 */
export const BOARD_FORMAT = 1;
const MOST_ELEMENTS = 100_000;
const LONGEST_NAME = 200;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value.length <= LONGEST_NAME;
const isPlace = (value: unknown) => Number.isFinite(value);

export function readBoardContent(
  given: unknown,
  longest: number,
  clean: (text: string) => string
): { content: string; text: string } {
  const root = readObject(given, longest, clean);
  hasForm(root, BOARD_FORMAT);
  const { elements, appState } = root;
  if (!Array.isArray(elements) || elements.length > MOST_ELEMENTS)
    throw new Error('no elements');
  if (!(appState === undefined || isObject(appState)))
    throw new Error('not built like a board');
  // Pictures have a place of their own later. Here they would fill the store.
  if (root.files !== undefined) throw new Error('files in a board');
  const ids = new Set<string>();
  const words: string[] = [];
  for (const element of elements) {
    if (!isObject(element)) throw new Error('no element');
    const { id, type, x, y, isDeleted, text, originalText, name } = element;
    if (!isName(id) || !isName(type) || !isPlace(x) || !isPlace(y))
      throw new Error('not built like an element');
    if (ids.has(id)) throw new Error('an element twice');
    ids.add(id);
    if (isDeleted === true) continue;
    // The original has no line breaks that only the width of the box made.
    const said = type === 'text' ? (originalText ?? text) : name;
    if (typeof said === 'string') words.push(said);
  }
  return keep(root, longest, words);
}
