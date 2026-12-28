export const STYLES = ['default', 'brand', 'scan-me'] as const;
export type QrStyle = (typeof STYLES)[number];
export const FORMATS = ['png', 'jpg', 'webp'] as const;
export type QrFormat = (typeof FORMATS)[number];
export type QrLevel = 'L' | 'M' | 'Q' | 'H';

export const MIME: Record<QrFormat, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

/** How many bytes the largest code holds, the most robust level first. */
const ROOM: [QrLevel, number][] = [
  ['H', 1_273],
  ['Q', 1_663],
  ['M', 2_331],
  ['L', 2_953],
];

/**
 * So many bytes with a logo, which is a code of version 20. Up to there a
 * decoder reads it in every style. It did not read the largest one, 40.
 */
const LOGO_ROOM = 382;

/** The most robust level with room for the text. A logo covers a part of the code, so with one only the first will do. Null: too long. */
export function levelFor(text: string, hasLogo: boolean): QrLevel | null {
  const size = new TextEncoder().encode(text).length;
  if (hasLogo) return size <= LOGO_ROOM ? 'H' : null;
  return ROOM.find(([, room]) => size <= room)?.[0] ?? null;
}

/**
 * The smallest code that may carry a logo. In the two smallest ones it covers
 * more than the code can repair, and here less than half of that. A larger one
 * is taken as soon as the text needs it.
 */
export const LOGO_VERSION = 6;

/** The grey of a colour, from 0 to 255, as a camera without colours has it. */
function greyOf(colour: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) =>
    Number.parseInt(colour.slice(at, at + 2), 16)
  );
  return Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue);
}
/** Below this, a common way of reading takes two greys for one. */
const APART = 25;

/** How bright a colour like #1a2b3c is, from 0 to 1. */
function brightness(colour: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(colour.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * A phone looks for dark on light. `lost`: the two are the same grey, so there
 * is nothing to read. `poor`: most phones can't tell them apart. `unsure`: some
 * may not read it. A logo covers a part of the code, so what is left has to be
 * clearer: with one, a decoder read 4.0 and failed at 3.5.
 */
export function colourTrouble(
  colour: string,
  background: string,
  hasLogo: boolean
): 'lost' | 'poor' | 'unsure' | null {
  const apart = Math.abs(greyOf(colour) - greyOf(background));
  if (apart < APART) return apart === 0 ? 'lost' : 'poor';
  const [front, back] = [brightness(colour), brightness(background)];
  const contrast =
    (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
  return contrast < (hasLogo ? 4 : 3) || front > back ? 'unsure' : null;
}

/** Breaks a title into lines that fit, inside a word only if the word alone is too long. */
export function linesOf(
  text: string,
  width: number,
  measure: (text: string) => number
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (measure(longer) <= width) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const sign of word) {
        if (line && measure(line + sign) > width) {
          lines.push(line);
          line = '';
        }
        line += sign;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

const LOGO = 64;
const SMALLEST = 32;
const LARGEST = 4_096;

/** An SVG is drawn anew in every size, so a small one is as good as any. */
const isDrawing = (type: string): boolean => type === 'image/svg+xml';

export function logoTrouble(
  width: number,
  height: number,
  type: string
): 'broken' | 'small' | 'large' | null {
  if (Math.min(width, height) < 1) return 'broken';
  if (!isDrawing(type) && Math.min(width, height) < SMALLEST) return 'small';
  return Math.max(width, height) > LARGEST ? 'large' : null;
}

/** The size of a logo in the middle, with its own proportions. */
export function logoSize(width: number, height: number, type: string) {
  const fits = LOGO / Math.max(width, height);
  const scale = isDrawing(type) ? fits : Math.min(1, fits);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
