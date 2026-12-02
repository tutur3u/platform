// Generic device chrome shared by the store screenshots (template.mjs) and the
// roadmap previews (showcase-template.mjs): a Sorbet-ink bezel around the
// screen and one status bar above the real capture. The captures come from
// Flutter widget tests, which draw no system status bar, so every frame adds
// the same one: the fixture wall clock (09:20, `StoreTeam.now`), full signal,
// Wi-Fi and a full battery, on the colour of the capture's top row.
//
// Geometry is in shares of the screen width, so one table serves every
// canvas size. `cutout` is the camera: an island pill (iOS phones), a
// punch-hole dot (Android phones) or none.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const TOKENS = JSON.parse(
  fs.readFileSync(
    fileURLToPath(
      new URL('../../packages/ui/src/sorbet-tokens.json', import.meta.url)
    ),
    'utf8'
  )
);

/** Sorbet colour roles (`color.<mode>`) and hues (`hues.<hue>.<mode>`). */
export const SORBET = {
  light: TOKENS.color.light,
  dark: TOKENS.color.dark,
  hues: TOKENS.hues,
};

/** The time every status bar shows: the capture's fixture wall clock. */
export const STATUS_TIME = '9:20';

/**
 * @typedef {'ios-phone' | 'android-phone' | 'tablet' | 'foldable'} ChromeKind
 * @type {Record<ChromeKind, { bezel: number, radius: number, screenRadius: number,
 *   status: number, time: number, inset: number, cutout: 'island' | 'dot' | null }>}
 */
export const DEVICE_CHROME = {
  'ios-phone': {
    bezel: 0.034,
    radius: 0.16,
    screenRadius: 0.13,
    status: 0.13,
    time: 0.044,
    inset: 0.1,
    cutout: 'island',
  },
  'android-phone': {
    bezel: 0.03,
    radius: 0.12,
    screenRadius: 0.095,
    status: 0.095,
    time: 0.036,
    inset: 0.065,
    cutout: 'dot',
  },
  tablet: {
    bezel: 0.026,
    radius: 0.06,
    screenRadius: 0.04,
    status: 0.034,
    time: 0.017,
    inset: 0.03,
    cutout: null,
  },
  foldable: {
    bezel: 0.02,
    radius: 0.05,
    screenRadius: 0.035,
    status: 0.042,
    time: 0.02,
    inset: 0.03,
    cutout: null,
  },
};

/**
 * The chrome for a device class on a store: iPhones and iPhone Duo outer get
 * the island, Android phones the punch hole.
 * @param {'phone' | 'tablet' | 'foldable' | string} frame
 * @param {'ios' | 'android' | string} store
 * @returns {ChromeKind | null}
 */
export function chromeKind(frame, store) {
  if (frame === 'phone')
    return store === 'android' ? 'android-phone' : 'ios-phone';
  if (frame === 'tablet' || frame === 'foldable') return frame;
  return null;
}

/**
 * Pixel geometry of a device whose outer width is [deviceWidth].
 * @param {ChromeKind} kind
 */
export function chromeGeometry(kind, deviceWidth) {
  const c = DEVICE_CHROME[kind];
  // deviceWidth = screen + 2 * bezel, with bezel a share of the screen.
  const screen = deviceWidth / (1 + 2 * c.bezel);
  return {
    bezel: c.bezel * screen,
    screen,
    radius: c.radius * screen,
    screenRadius: c.screenRadius * screen,
    status: c.status * screen,
  };
}

const ICON_SIGNAL =
  '<svg viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>';
const ICON_WIFI =
  '<svg viewBox="0 0 16 12"><path d="M8 2.6c2.3 0 4.4.9 6 2.4l1.3-1.4A10.6 10.6 0 0 0 8 .6 10.6 10.6 0 0 0 .7 3.6L2 5c1.6-1.5 3.7-2.4 6-2.4Zm0 3.6c1.3 0 2.5.5 3.5 1.3l1.3-1.4A7 7 0 0 0 8 4.2a7 7 0 0 0-4.8 1.9l1.3 1.4c1-.8 2.2-1.3 3.5-1.3Zm0 3.5c.5 0 1 .2 1.3.5L8 11.6 6.7 10.2c.3-.3.8-.5 1.3-.5Z"/></svg>';
const ICON_BATTERY =
  '<svg viewBox="0 0 27 12"><rect x=".6" y=".6" width="22.8" height="10.8" rx="3.2" fill="none" stroke="currentColor" stroke-opacity=".4" stroke-width="1.2"/><rect x="2.4" y="2.4" width="19.2" height="7.2" rx="1.8"/><path d="M25 4v4c.8-.3 1.4-1.1 1.4-2S25.8 4.3 25 4Z" fill-opacity=".45"/></svg>';

/** Sorbet ink or Sorbet background, whichever reads on [rgb]. */
export function statusInk([r, g, b]) {
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.5 ? SORBET.light.foreground : SORBET.dark.foreground;
}

/** `#rrggbb` for an `[r, g, b]` triple. */
export function hex([r, g, b]) {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The status bar row, sized in `em` of its own font size (the time text), so
 * the caller sets one `font-size` and one height. [rgb] is the colour of the
 * capture's top row, which the bar continues.
 * @param {ChromeKind} kind
 * @param {[number, number, number]} rgb
 * @param {string} [style] sizing from `chromeStyles(...).status`
 */
export function statusBarHtml(kind, rgb, style = '') {
  const c = DEVICE_CHROME[kind];
  const cutout =
    c.cutout === 'island'
      ? '<i class="cutout island"></i>'
      : c.cutout === 'dot'
        ? '<i class="cutout dot"></i>'
        : '';
  return `<div class="statusbar ${kind}" style="${style};background:${hex(rgb)};color:${statusInk(rgb)}"><span class="time">${STATUS_TIME}</span>${cutout}<span class="icons">${ICON_SIGNAL}${ICON_WIFI}${ICON_BATTERY}</span></div>`;
}

/**
 * Styles for `.device`, `.screen` and `.statusbar`; sizes are in `em` of the
 * status bar's font size (the time) or set inline by the caller.
 */
export const CHROME_CSS = `
.device{position:absolute;background:${SORBET.dark.ground};box-shadow:inset 0 0 0 .12em rgba(255,255,255,.08)}
.device .screen{position:relative;overflow:hidden;width:100%;height:100%;background:${SORBET.light.background}}
.device .screen img.raw{display:block;width:100%;height:auto}
.statusbar{position:relative;display:flex;align-items:center;justify-content:space-between;width:100%;font-family:Nunito,ui-rounded,system-ui,sans-serif;font-weight:800;line-height:1;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.statusbar .icons{display:flex;align-items:center;gap:.32em}
.statusbar svg{display:block;height:.7em;width:auto;fill:currentColor}
.statusbar .cutout{position:absolute;left:50%;transform:translateX(-50%);background:#000;display:block}
.statusbar .island{width:7.2em;height:2.1em;border-radius:1.05em}
.statusbar .dot{width:.72em;height:.72em;border-radius:50%}
.device.foldable .screen::after{content:'';position:absolute;top:0;bottom:0;left:50%;width:1.2%;transform:translateX(-50%);background:linear-gradient(90deg,rgba(38,33,43,0),rgba(38,33,43,.14) 50%,rgba(38,33,43,0));pointer-events:none}
`;

/**
 * Inline styles that size one device of [kind] at outer width [deviceWidth].
 * Returns the pieces' CSS and the status bar height in pixels.
 * @param {ChromeKind} kind
 * @param {number} deviceWidth
 */
export function chromeStyles(kind, deviceWidth) {
  const c = DEVICE_CHROME[kind];
  const g = chromeGeometry(kind, deviceWidth);
  const font = c.time * g.screen;
  return {
    geometry: g,
    device: `padding:${g.bezel}px;border-radius:${g.radius}px`,
    screen: `border-radius:${g.screenRadius}px`,
    status: `height:${g.status}px;font-size:${font}px;padding:0 ${c.inset * g.screen}px`,
  };
}

/**
 * The colour of the top row of a raw capture, averaged, as `[r, g, b]`.
 * @param {import('sharp')} sharp
 * @param {string | Buffer} input
 */
export async function topRowColor(sharp, input) {
  const { data, info } = await sharp(input)
    .removeAlpha()
    .extract({ left: 0, top: 0, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  // One corner pixel: the app's top bar is a flat Sorbet surface, and the
  // corner stays clear of titles and buttons.
  if (info.channels < 3) return [data[0], data[0], data[0]];
  return [data[0], data[1], data[2]];
}
