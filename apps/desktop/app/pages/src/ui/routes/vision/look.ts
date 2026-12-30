import type { Colour, Size } from '../../../../../src/shared/vision/board';

/** Each colour comes from the theme, so it fits light, dark and every look. */
const HUES: Record<Exclude<Colour, 'plain'>, string> = {
  peach: '--orange',
  mint: '--green',
  sky: '--blue',
  lilac: '--purple',
  butter: '--yellow',
};
export const paint = (colour: Colour) =>
  colour === 'plain'
    ? { backgroundColor: 'var(--card)', borderColor: 'var(--border)' }
    : {
        backgroundColor: `color-mix(in oklab, var(${HUES[colour]}) 18%, var(--card))`,
        borderColor: `color-mix(in oklab, var(${HUES[colour]}) 42%, var(--card))`,
      };

/** The same colour as a small dot to choose it by, so stronger. */
export const dotOf = (colour: Colour) => ({
  backgroundColor:
    colour === 'plain'
      ? 'var(--card)'
      : `color-mix(in oklab, var(${HUES[colour]}) 65%, var(--card))`,
});

/** In the measure of the board, which is 1600 wide. */
export const LETTERS: Record<Size, number> = { s: 20, m: 28, l: 44, xl: 72 };
