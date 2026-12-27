import type { Colours, Corners, Drawn, Font } from './ready.ts';

/**
 * Works out every colour of a person's own theme from one or two they chose.
 * Only the lightness moves, until each text reads on each ground. So no choice
 * and no imported file can make text hard to read.
 */

/** Text on its ground, and what only has to be seen. */
const TEXT = 4.5;
const SEEN = 3;

type Channels = [red: number, green: number, blue: number];
/** Lightness, strength and hue, as evenly as the eye sees them (OKLCH). */
type Lch = [light: number, strength: number, hue: number];

const toLinear = (part: number) => {
  const x = part / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (x: number) =>
  x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;

const linear = (hex: string): Channels => {
  const part = (at: number) =>
    toLinear(Number.parseInt(hex.slice(at, at + 2), 16));
  return [part(1), part(3), part(5)];
};

export function luminance(hex: string): number {
  const [red, green, blue] = linear(hex);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrast(one: string, other: string): number {
  const [a, b] = [luminance(one), luminance(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const DEGREE = Math.PI / 180;

function toLch(hex: string): Lch {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const light = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  return [light, Math.hypot(x, y), Math.atan2(y, x) / DEGREE];
}

function lchToLinear([light, strength, hue]: Lch): Channels {
  const x = strength * Math.cos(hue * DEGREE);
  const y = strength * Math.sin(hue * DEGREE);
  const l = (light + 0.3963377774 * x + 0.2158037573 * y) ** 3;
  const m = (light - 0.1055613458 * x - 0.0638541728 * y) ** 3;
  const s = (light - 0.0894841775 * x - 1.291485548 * y) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const isShown = (colour: Lch) =>
  lchToLinear(colour).every((part) => part > -1e-4 && part < 1.0001);

/** If the screen cannot show a colour, only its strength goes down. */
function fromLch([light, strength, hue]: Lch): string {
  const l = Math.min(1, Math.max(0, light));
  let most = strength;
  if (!isShown([l, most, hue])) {
    let least = 0;
    for (let step = 0; step < 18; step += 1) {
      const middle = (least + most) / 2;
      if (isShown([l, middle, hue])) least = middle;
      else most = middle;
    }
    most = least;
  }
  const parts = lchToLinear([l, most, hue]).map((part) =>
    Math.round(255 * Math.min(1, Math.max(0, fromLinear(Math.max(0, part)))))
      .toString(16)
      .padStart(2, '0')
  );
  return `#${parts.join('')}`;
}

/** Moves away from the grounds until the colour reads on all of them. */
function readable(hex: string, grounds: string[], least: number): string {
  const [light, strength, hue] = toLch(hex);
  const mean =
    grounds.reduce((sum, ground) => sum + luminance(ground), 0) /
    grounds.length;
  const onLight = mean > 0.18;
  for (let step = 0; step <= 100; step += 1) {
    const moved = onLight
      ? light - (step * light) / 100
      : light + (step * (1 - light)) / 100;
    const colour = fromLch([moved, strength, hue]);
    if (grounds.every((ground) => contrast(colour, ground) >= least))
      return colour;
  }
  return onLight ? '#000000' : '#ffffff';
}

const BLUE = { light: '#2a55a8', dark: '#b5cdff' };

export type Chosen = {
  main: string;
  /** Null leaves the grounds without a tint. */
  background: string | null;
};

export function derive({ main, background }: Chosen, dark: boolean): Colours {
  const [light, strength, hue] = toLch(main);
  const [, tint, tintHue] = background ? toLch(background) : [0, 0, 0];
  const isGrey = strength < 0.03;
  const quiet = Math.min(1, tint / 0.05);
  const loud = Math.min(dark ? 1.5 : 1.9, tint / 0.05);
  const calm = (l: number, c: number) => fromLch([l, c * quiet, tintHue]);
  const ground = (l: number, c: number) => fromLch([l, c * loud, tintHue]);
  const chosen = (greyLight: number, greyTint: number, l: number, c: number) =>
    isGrey ? ground(greyLight, greyTint) : fromLch([l, c, hue]);

  const grounds = dark
    ? {
        ground: ground(0.225, 0.018),
        surface: ground(0.198, 0.015),
        card: calm(0.243, 0.02),
        soft: chosen(0.295, 0.022, 0.31, Math.min(0.055, strength * 0.45)),
      }
    : {
        ground: ground(0.966, 0.02),
        surface: ground(0.989, 0.007),
        card: '#ffffff',
        soft: chosen(0.945, 0.026, 0.94, Math.min(0.036, strength * 0.3)),
      };
  const pages = [grounds.ground, grounds.surface, grounds.card];
  const all = [...pages, grounds.soft];
  const ink = readable(dark ? calm(0.955, 0.012) : calm(0.255, 0.022), all, 7);
  const accent = isGrey
    ? ink
    : readable(
        dark
          ? fromLch([Math.max(light, 0.8), Math.min(strength, 0.13), hue])
          : fromLch([Math.min(light, 0.56), strength, hue]),
        all,
        TEXT
      );
  return {
    ...grounds,
    ink,
    muted: readable(calm(dark ? 0.74 : 0.52, 0.022), all, TEXT),
    hairline: dark ? ground(0.335, 0.028) : ground(0.918, 0.02),
    accent,
    accentInk:
      contrast('#ffffff', accent) >= TEXT
        ? '#ffffff'
        : readable(fromLch([0.2, 0.03, hue]), [accent], TEXT),
    ring: isGrey ? readable(dark ? BLUE.dark : BLUE.light, all, SEEN) : accent,
    field: readable(calm(dark ? 0.56 : 0.63, 0.022), pages, SEEN),
  };
}

/** Whether the main colour had to move in light mode, and which way. */
export function movedMain(chosen: Chosen): 'darker' | 'lighter' | null {
  const [light, strength] = toLch(chosen.main);
  if (strength < 0.03) return null;
  const [used] = toLch(derive(chosen, false).accent);
  if (Math.abs(used - light) < 0.01) return null;
  return used < light ? 'darker' : 'lighter';
}

/** What has to read on what. Kept beside the rules, and checked in a test. */
export const PAIRS: readonly [keyof Colours, (keyof Colours)[], number][] = [
  ['ink', ['ground', 'surface', 'card', 'soft'], TEXT],
  ['muted', ['ground', 'surface', 'card', 'soft'], TEXT],
  ['accent', ['ground', 'surface', 'card', 'soft'], TEXT],
  ['accentInk', ['accent'], TEXT],
  ['ring', ['ground', 'surface', 'card', 'soft'], SEEN],
  ['field', ['ground', 'surface', 'card'], SEEN],
];

export const drawnOwn = (
  theme: Chosen & { corners: Corners; font: Font },
  dark: boolean
): Drawn => ({
  colours: derive(theme, dark),
  corners: theme.corners,
  font: theme.font,
});
