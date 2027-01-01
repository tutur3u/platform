import type { Rectangle } from 'electron';

/** Between the hint and what it names, and at least to each edge. */
const GAP = 8;
/** Narrower than this beside the sidebar, it stands under the button instead. */
const LEAST = 120;
const MOST = 320;
/** No name is longer. The rest of it would hide the page. */
export const HINT_LIMIT = 200;

export type Size = { width: number; height: number };
/** Where the button lies in the window, and where the free space beside it begins. */
export type HintAt = { button: Rectangle; beside: number | null };

/** One short text without control characters, or nothing. */
export function hintText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value
    .slice(0, 4 * HINT_LIMIT)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const letters = [...text];
  return letters.length > HINT_LIMIT
    ? `${letters.slice(0, HINT_LIMIT - 1).join('')}…`
    : text;
}

const roomBeside = ({ beside }: HintAt, space: Size) =>
  beside === null ? 0 : space.width - beside - 2 * GAP;
const isBeside = (at: HintAt, space: Size) => roomBeside(at, space) >= LEAST;

/** The most that a hint may take there. */
export function hintRoom(at: HintAt, space: Size): Size {
  const across = isBeside(at, space)
    ? roomBeside(at, space)
    : space.width - 2 * GAP;
  return {
    width: Math.max(1, Math.min(MOST, across)),
    height: Math.max(1, space.height - 2 * GAP),
  };
}

const within = (value: number, size: number, all: number) =>
  Math.round(Math.max(GAP, Math.min(value, all - size - GAP)));

/** Beside the sidebar at the height of the button, or else under or over it. */
export function hintPlace(at: HintAt, size: Size, space: Size): Rectangle {
  const room = hintRoom(at, space);
  const width = Math.min(size.width, room.width);
  const height = Math.min(size.height, room.height);
  const { button } = at;
  if (at.beside !== null && isBeside(at, space))
    return {
      x: within(at.beside + GAP, width, space.width),
      y: within(button.y + (button.height - height) / 2, height, space.height),
      ...{ width, height },
    };
  const under = button.y + button.height + (at.beside === null ? 16 : GAP / 2);
  const fits = under + height + GAP <= space.height;
  return {
    x: within(button.x, width, space.width),
    y: within(fits ? under : button.y - height - GAP / 2, height, space.height),
    ...{ width, height },
  };
}
