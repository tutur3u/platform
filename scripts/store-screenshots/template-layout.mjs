// Layout numbers for the store images. Definitions are in `cq`, one percent
// of the canvas width, so a layout scales with its target; screenshotLayout
// turns them into pixels for the page script (template-script.mjs), which
// measures the caption and places the device or window card.
//
// Layouts follow the shape of the target:
//   stack   caption centred above a framed device (phones, Play phone, 7"
//           tablet, iPhone Duo outer)
//   tablet  caption above a wide framed tablet (iPad 13", Play 10" tablet)
//   side    caption left, framed foldable right, centred on the height
//           (iPhone Duo inner, landscape)
//   window  caption left, a plain window card right (Mac, Windows)

export const LAYOUTS = ['stack', 'tablet', 'side', 'window'];

/** Sorbet colours the field, wave, chip and caption use. */
export const COLORS = {
  field: '#dce7ff',
  wave: '#fffbfa',
  ink: '#26212b',
  chipInk: '#2a55a8',
  white: '#ffffff',
  dot: '#aee6a4',
  windowDot: '#cdc8d1',
};

/** Longest headline, in lines; longer text shrinks until it fits. */
export const MAX_HEADLINE_LINES = 2;

/** Smallest headline as a share of the canvas width, per frame class. */
export const MIN_HEADLINE_RATIO = { phone: 0.042, large: 0.026 };

/** Smallest chip text as a share of the canvas width, per frame class. */
export const MIN_CHIP_RATIO = { phone: 0.026, large: 0.016 };

/** The class a target's headline minimum belongs to. */
export function headlineClass(target) {
  return target.frame === 'phone' ? 'phone' : 'large';
}

/**
 * Wave crest offset in `cq` for frame [index] of a locale's set. A slow sine
 * keeps neighbours close, so a row of frames reads as one strip.
 */
export function waveOffset(index) {
  return Math.round(Math.sin(index * 0.9) * 40) / 10;
}

// Phones, the 7" tablet and iPhone Duo outer: the device sits at one fixed
// height under a centred caption, so a locale's set lines up as one strip.
// On a tall canvas it narrows (down to `fit.minW`) to show the whole device
// above a `fit.bottom` margin; on a short one it keeps its width and bleeds
// well off the bottom edge rather than clipping the app's dock.
const STACK = {
  caption: {
    x: 7,
    w: 86,
    y: 11,
    align: 'center',
    headline: 11.5,
    overline: 3.3,
  },
  card: {
    x: 8,
    w: 84,
    yMode: 'fixed',
    y: 42,
    radius: 7,
    fit: { bottom: 6, minW: 70 },
  },
  wave: { mode: 'height', value: 120 },
};

// iPad 13" and the Play 10" tablet: a wide device under the caption, bleeding
// off the bottom edge.
const TABLET = {
  caption: { x: 8, w: 84, y: 9, align: 'center', headline: 8, overline: 2.6 },
  card: { x: 7, w: 86, yMode: 'fixed', y: 31, radius: 5 },
  wave: { mode: 'card', value: 26 },
};

const SIDE = {
  caption: {
    x: 6,
    w: 31,
    align: 'left',
    centerAt: 0.5,
    headline: 4.4,
    overline: 1.7,
  },
  card: { x: 39, w: 58, yMode: 'center', radius: 3.2 },
  wave: { mode: 'bottom', value: 0.3, relativeTo: 'height' },
};

const WINDOW = {
  caption: {
    x: 6,
    w: 29,
    align: 'left',
    centerAt: 0.46,
    headline: 4.2,
    overline: 1.6,
  },
  // The window sits wholly on the canvas: its capture is the app's text, so
  // no edge of it may be cut off.
  card: { x: 36, w: 59, yMode: 'center', radius: 1.8 },
  wave: { mode: 'bottom', value: 0.32, relativeTo: 'height' },
};

const BY_LAYOUT = { stack: STACK, tablet: TABLET, side: SIDE, window: WINDOW };

/** The layout definition for [layout], in `cq`. */
export function layoutDefinition(layout) {
  const definition = BY_LAYOUT[layout];
  if (!definition) throw new Error(`Unknown layout ${layout}`);
  return definition;
}

/**
 * The spec the page script receives for [target]: pixel numbers for the
 * caption, the device or window card and the wave.
 * @param {{ width: number, height: number, layout: string, frame: string }} target
 * @param {{ index?: number }} [options]
 */
export function screenshotLayout(target, { index = 0 } = {}) {
  const cq = target.width / 100;
  const def = layoutDefinition(target.layout);
  const { caption, card } = def;
  const spec = {
    layout: target.layout,
    width: target.width,
    height: target.height,
    cq,
    kind: target.frame,
    minHeadline: Math.round(
      target.width * MIN_HEADLINE_RATIO[headlineClass(target)]
    ),
    caption: {
      x: caption.x * cq,
      w: caption.w * cq,
      y: caption.y == null ? null : caption.y * cq,
      centerAt: caption.centerAt ?? null,
      align: caption.align,
      headline: Math.round(caption.headline * cq),
      overline: Math.round(caption.overline * cq * 10) / 10,
    },
    card: {
      x: card.x * cq,
      w: card.w * cq,
      yMode: card.yMode,
      y: (card.y ?? 0) * cq,
      gap: (card.gap ?? 0) * cq,
      bleed: card.bleed ?? 0,
      radius: card.radius * cq,
      fit: card.fit
        ? { bottom: card.fit.bottom * cq, minW: card.fit.minW * cq }
        : null,
    },
    wave: {
      mode: def.wave.mode,
      value:
        def.wave.relativeTo === 'height'
          ? def.wave.value * (target.height / cq)
          : def.wave.value,
      offset: waveOffset(index),
    },
  };
  return spec;
}
