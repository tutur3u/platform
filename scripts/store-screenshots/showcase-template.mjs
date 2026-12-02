// Geometry and HTML for the roadmap feature previews: one real app capture in
// a generic device frame (device-chrome.mjs) with the shared status bar, on a
// transparent canvas, with no headline and no field. The page that shows the
// image supplies the caption and the background. The Mac preview is a plain
// window card with a neutral title strip, and the open iPhone Duo keeps a thin
// centre line.
import {
  CHROME_CSS,
  DEVICE_CHROME,
  SORBET,
  statusBarHtml,
} from './device-chrome.mjs';
import { FONT_CSS_URL } from './template-css.mjs';

/**
 * Frame proportions relative to the capture width. Phones, tablets and the
 * foldable take their bezel, corner radii and status bar from `DEVICE_CHROME`;
 * `bar` is the window title strip (mac-window only); `margin` leaves room for
 * the drop shadow.
 */
const chrome = (kind, margin) => ({
  kind,
  bezel: DEVICE_CHROME[kind].bezel,
  radius: DEVICE_CHROME[kind].radius,
  screen: DEVICE_CHROME[kind].screenRadius,
  status: DEVICE_CHROME[kind].status,
  bar: 0,
  margin,
});

export const SHOWCASE_FRAMES = {
  phone: chrome('ios-phone', 0.1),
  tablet: chrome('tablet', 0.08),
  foldable: chrome('foldable', 0.08),
  'mac-window': {
    kind: null,
    bezel: 0,
    radius: 0.014,
    screen: 0.014,
    status: 0,
    bar: 0.034,
    margin: 0.06,
  },
};

const THEMES = {
  light: {
    titlebar: '#ffffff',
    dot: '#cdc8d1',
    hairline: 'rgba(38,33,43,.1)',
    shadow: ['rgba(38,33,43,.08)', 'rgba(42,85,168,.22)'],
    seam: 'rgba(38,33,43,.22)',
  },
  dark: {
    titlebar: '#2a2830',
    dot: '#4a4752',
    hairline: 'rgba(255,255,255,.12)',
    shadow: ['rgba(0,0,0,.3)', 'rgba(0,0,0,.5)'],
    seam: 'rgba(0,0,0,.5)',
  },
};

/** Sorbet backgrounds as `[r, g, b]`, for a status bar without a capture. */
const THEME_BACKGROUND = {
  light: [0xff, 0xfb, 0xfa],
  dark: [0x18, 0x15, 0x1c],
};

/**
 * Pixel layout of one preview. [rawWidth] x [rawHeight] is the capture; the
 * canvas is sized so its long edge is at most [device.maxEdge].
 */
export function showcaseLayout(device, rawWidth, rawHeight) {
  const f = SHOWCASE_FRAMES[device.frame];
  const aspect = rawHeight / rawWidth;
  const widthUnits = 1 + 2 * f.bezel + 2 * f.margin;
  const heightUnits = aspect + f.status + f.bar + 2 * f.bezel + 2 * f.margin;
  // Rounding each part to whole pixels can add a pixel or two; step the
  // screen width down until the canvas keeps to the cap.
  let sw = Math.floor(device.maxEdge / Math.max(widthUnits, heightUnits));
  const px = (value) => Math.round(value * sw);
  const extent = () =>
    Math.max(
      sw + 2 * px(f.bezel) + 2 * px(f.margin),
      Math.round(sw * aspect) +
        px(f.status) +
        px(f.bar) +
        2 * px(f.bezel) +
        2 * px(f.margin)
    );
  while (extent() > device.maxEdge) sw -= 1;
  const bezel = px(f.bezel);
  const bar = px(f.bar);
  const status = px(f.status);
  const margin = px(f.margin);
  const screenHeight = Math.round(sw * aspect);
  return {
    kind: device.frame,
    chrome: f.kind,
    status,
    screenWidth: sw,
    screenHeight,
    bezel,
    bar,
    margin,
    radius: px(f.radius),
    screenRadius: px(f.screen),
    deviceWidth: sw + 2 * bezel,
    deviceHeight: screenHeight + status + bar + 2 * bezel,
    width: sw + 2 * bezel + 2 * margin,
    height: screenHeight + status + bar + 2 * bezel + 2 * margin,
  };
}

function titleStrip(layout, t) {
  const dot = Math.round(layout.bar * 0.36);
  const dots = [0, 1, 2]
    .map(
      () => `<i style="width:${dot}px;height:${dot}px;background:${t.dot}"></i>`
    )
    .join('');
  return `<div class="bar" style="height:${layout.bar}px;background:${t.titlebar};gap:${Math.round(dot * 0.8)}px;padding-left:${Math.round(layout.bar * 0.6)}px">${dots}</div>`;
}

/**
 * The page to screenshot with a transparent background. [statusRgb] is the
 * capture's top-row colour, which the status bar continues; it defaults to
 * the theme's Sorbet background.
 * @param {{ layout: ReturnType<typeof showcaseLayout>,
 *   theme: 'light' | 'dark', rawUrl: string,
 *   statusRgb?: [number, number, number] }} input
 */
export function showcaseHtml({ layout, theme, rawUrl, statusRgb }) {
  const t = THEMES[theme];
  const mac = layout.kind === 'mac-window';
  const folded = layout.kind === 'foldable';
  const sw = layout.screenWidth;
  const seam = folded
    ? `<div class="seam" style="width:${Math.max(2, Math.round(sw * 0.006))}px;background:linear-gradient(90deg,transparent,${t.seam} 50%,transparent)"></div>`
    : '';
  const shadow = [
    `0 ${Math.round(sw * 0.018)}px ${Math.round(sw * 0.036)}px ${t.shadow[0]}`,
    `0 ${Math.round(sw * 0.06)}px ${Math.round(sw * 0.12)}px ${t.shadow[1]}`,
  ].join(',');
  const rim = mac || theme === 'dark' ? `0 0 0 1px ${t.hairline},` : '';
  const status = layout.chrome
    ? statusBarHtml(
        layout.chrome,
        statusRgb ?? THEME_BACKGROUND[theme],
        `height:${layout.status}px;font-size:${DEVICE_CHROME[layout.chrome].time * sw}px;padding:0 ${DEVICE_CHROME[layout.chrome].inset * sw}px`
      )
    : '';
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${FONT_CSS_URL}"><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${layout.width}px;height:${layout.height}px;background:transparent;overflow:hidden}
body{position:relative}
.card{position:absolute;left:${layout.margin}px;top:${layout.margin}px;width:${layout.deviceWidth}px;height:${layout.deviceHeight}px;border-radius:${layout.radius}px;overflow:hidden;background:${layout.chrome ? SORBET.dark.ground : t.titlebar};padding:${layout.bezel}px;box-shadow:${rim}${shadow}}
.card .screen{position:relative;overflow:hidden;border-radius:${layout.chrome ? layout.screenRadius : 0}px}
${CHROME_CSS}
.bar{display:flex;align-items:center;width:100%;flex:none}
.bar i{display:block;border-radius:50%}
.raw{display:block;width:${sw}px;height:${layout.screenHeight}px}
.seam{position:absolute;top:0;bottom:0;left:50%;transform:translateX(-50%);pointer-events:none}
</style></head><body><div class="card">${mac ? titleStrip(layout, t) : ''}<div class="screen">${status}<div style="position:relative"><img class="raw" src="${rawUrl}" alt="">${seam}</div></div></div></body></html>`;
}
