import {
  chromeKind,
  chromeStyles,
  SORBET,
  statusBarHtml,
} from './device-chrome.mjs';
import { BASE_CSS, FONT_CSS_URL } from './template-css.mjs';
import { MAX_HEADLINE_LINES, screenshotLayout } from './template-layout.mjs';
import { LAYOUT_SCRIPT } from './template-script.mjs';

export { FONT_CSS_URL };

/** The Sorbet light background, as the status bar colour without a capture. */
const DEFAULT_STATUS_RGB = [0xff, 0xfb, 0xfa];

function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function attr(value) {
  return escapeHtml(JSON.stringify(value));
}

/** Neutral line glyphs for a Windows title strip: minimise, maximise, close. */
const WINDOWS_CONTROLS = ['min', 'max', 'close']
  .map((kind) => `<b class="${kind}"></b>`)
  .join('');

/** The plain title strip of a window card: grey dots, or Windows controls. */
function stripHtml(kind) {
  if (kind === 'windows')
    return `<div class="strip win">${WINDOWS_CONTROLS}</div>`;
  return '<div class="strip"><i></i><i></i><i></i></div>';
}

/**
 * A card holding the raw capture; a window card adds a plain title strip, with
 * [windowStrip] naming the style (`windows` for Microsoft Store targets).
 */
function card(url, data, { windowStrip = false, kind = '' } = {}) {
  const strip = windowStrip ? stripHtml(windowStrip) : '';
  return `<div class="card ${kind}" data-card="${attr(data)}">${strip}<img class="raw" src="${url}" alt=""></div>`;
}

function caption(headline) {
  return `<div class="caption"><h1 class="headline">${escapeHtml(headline)}</h1></div>`;
}

function waveHtml(wave) {
  return `<div class="wave" data-wave="${attr(wave)}"></div>`;
}

function page(body, width, height, fontCss) {
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${fontCss}">
<style>${BASE_CSS}</style></head>
<body style="width:${width}px;height:${height}px">${body}<script>${LAYOUT_SCRIPT}</script></body></html>`;
}

/** Layout numbers for a listing screenshot of [target]. */
export function screenshotSpec(target, options) {
  return { ...screenshotLayout(target, options), maxLines: MAX_HEADLINE_LINES };
}

/**
 * The Sorbet hue behind each screen: the field runs from the hue's `calm`
 * tone at the top to its `fill` tone at the bottom, so a locale's set reads
 * as one strip of related colours.
 */
export const FEATURE_HUES = {
  dashboard: 'orange',
  assistant: 'purple',
  tasks: 'blue',
  calendar: 'green',
  'time-tracker': 'yellow',
  finance: 'teal',
  habits: 'pink',
  notes: 'red',
};

/**
 * A framed device holding the raw capture under one status bar. [chrome] is
 * the device class from `chromeKind`; [statusRgb] is the capture's top-row
 * colour, which the status bar continues.
 */
function device(url, data, chrome, statusRgb) {
  const styles = chromeStyles(chrome, data.w);
  const payload = {
    ...data,
    bezel: styles.geometry.bezel,
    status: styles.geometry.status,
  };
  return `<div class="card device ${chrome}" data-card="${attr(payload)}" style="${styles.device}"><div class="screen" style="${styles.screen}">${statusBarHtml(chrome, statusRgb, styles.status)}<img class="raw" src="${url}" alt=""></div></div>`;
}

export function screenshotHtml({
  target,
  index = 0,
  headline,
  feature,
  rawUrl,
  statusRgb = DEFAULT_STATUS_RGB,
  fontCss = FONT_CSS_URL,
}) {
  const spec = screenshotSpec(target, { index });
  const main = { ...spec.card, main: true, z: 2 };
  const chrome =
    target.layout === 'window' ? null : chromeKind(target.frame, target.store);
  const cards = chrome
    ? device(rawUrl, main, chrome, statusRgb)
    : card(rawUrl, main, {
        windowStrip: target.store === 'windows' ? 'windows' : 'mac',
      });
  const hue =
    SORBET.hues[FEATURE_HUES[feature] ?? FEATURE_HUES.dashboard].light;
  const body = `<div class="artwork" data-feature="${escapeHtml(feature ?? 'dashboard')}" style="--calm:${hue.calm};--fill:${hue.fill}">
${caption(headline)}
${cards}
</div>`;
  return { html: page(body, target.width, target.height, fontCss), spec };
}

const FEATURE = { width: 1024, height: 500 };
const HERO = { width: 1920, height: 1080 };

function graphicSpec(size, wave) {
  return {
    ...size,
    cq: size.width / 100,
    caption: null,
    minHeadline: 0,
    maxLines: MAX_HEADLINE_LINES,
    wave,
  };
}

function bottomCard(x, w, radius, bleed = 0.06) {
  return { x, w, yMode: 'bottom', bleed, radius, main: false, z: 1 };
}

/** Play feature graphic: app icon and name beside two phone cards. */
export function featureGraphicHtml({
  iconUrl,
  phoneUrls,
  fontCss = FONT_CSS_URL,
}) {
  const [front, back] = phoneUrls;
  const spec = graphicSpec(FEATURE, {
    mode: 'bottom',
    value: 17,
    offset: 0,
  });
  const body = `${waveHtml(spec.wave)}
<div style="position:absolute;left:72px;top:0;bottom:0;display:flex;align-items:center;gap:28px">
  <img src="${iconUrl}" alt="" style="width:132px;height:132px;border-radius:30px;box-shadow:0 10px 30px rgba(38,33,43,.16)">
  <span data-font style="font-weight:900;font-size:76px;letter-spacing:-0.04em">Tuturuuu</span>
</div>
${card(back, bottomCard(620, 170, 16, 0.02))}
${card(front, bottomCard(800, 190, 18, 0.02))}`;
  return { html: page(body, FEATURE.width, FEATURE.height, fontCss), spec };
}

/** Microsoft Store hero: a desktop window and a phone card, no text. */
export function heroHtml({ desktopUrl, phoneUrl, fontCss = FONT_CSS_URL }) {
  const spec = graphicSpec(HERO, { mode: 'bottom', value: 20, offset: 0 });
  const body = `${waveHtml(spec.wave)}
${card(desktopUrl, bottomCard(200, 1280, 20), { windowStrip: 'windows' })}
${card(phoneUrl, { ...bottomCard(1370, 380, 28), z: 2 })}`;
  return { html: page(body, HERO.width, HERO.height, fontCss), spec };
}
