/** What the styles of a page say about a piece of its text: whether a person sees it. Only for text, nothing is drawn. */

type Colour = readonly [number, number, number];
/** `gone`: neither this nor anything inside is shown. `unsure`: it may be out of sight, but that cannot be told for certain. */
export interface Look { gone: boolean; shown: boolean; /** Of its letters, in px. NaN: cannot be told. */ size: number; clear: number; unsure: boolean; colour?: Colour | 'none'; back?: Colour }
export const PLAIN: Look = { gone: false, shown: true, size: 16, clear: 1, unsure: false, colour: [0, 0, 0], back: [255, 255, 255] };

export const BLOCKS = new Set(['P', 'DIV', 'TABLE', 'TR', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'HR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ADDRESS', 'DL', 'DT', 'DD', 'CENTER']);
/** Letters smaller than this are no letters to a person. */
const TINY = 4;
/** Parts of a table grow with what they hold, whatever height they are given. */
const TABLES = new Set(['TABLE', 'TR', 'TD', 'TH']);

/** A style without remarks and quoted words, with its escaped letters as they are meant. What stands in brackets parts nothing. */
function clean(css: string) {
  let [out, depth, address] = ['', 0, false];
  for (let at = 0; at < css.length; at += 1) {
    const sign = css[at]!;
    if (sign === '/' && css[at + 1] === '*' && !address) {
      const end = css.indexOf('*/', at + 2);
      if (end < 0) break;
      at = end + 1;
      out += ' ';
    } else if (sign === '\\') {
      const code = /^[0-9a-f]{1,6}/i.exec(css.slice(at + 1, at + 7))?.[0];
      const letter = code ? String.fromCodePoint(Math.min(Number.parseInt(code, 16), 0x10ffff)) : css[at + 1] ?? '';
      at += code ? code.length + Number(/\s/.test(css[at + 1 + code.length] ?? '')) : 1;
      out += /[\w-]/.test(letter) ? letter : '_';
    } else if ((sign === '"' || sign === "'") && !address) {
      for (at += 1; at < css.length && css[at] !== sign && css[at] !== '\n'; at += 1) if (css[at] === '\\') at += 1;
      out += '""';
    } else {
      if (sign === '(') { depth += 1; address ||= /url$/i.test(css.slice(Math.max(0, at - 3), at)); }
      if (sign === ')' && depth) { depth -= 1; address &&= depth > 0; }
      if (!address || sign === '(') out += depth && /[;:{}]/.test(sign) ? ' ' : sign;
    }
  }
  return out;
}

const UNITS: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 37.8, mm: 3.78, q: 0.945, rem: 16, vw: 10, vh: 8, vmin: 8, vmax: 10 };
/** In px. NaN when only a browser can tell, undefined when a browser would pass over it. */
function length(value: string, around: number): number | undefined {
  const [, number, unit] = /^([+-]?(?:\d{1,20}(?:\.\d{0,20})?|\.\d{1,20})(?:e[+-]?\d{1,3})?)([a-z]{1,4}|%)?$/.exec(value) ?? [];
  if (number === undefined) return /^(?:calc|min|max|clamp|var|env)\(/.test(value) ? Number.NaN : undefined;
  const n = Number(number);
  if (n === 0) return 0;
  // Old pages may leave the unit out, and newer ones may not.
  if (!unit) return Number.NaN;
  if (unit === '%') return n / 100 * around;
  if (unit === 'em') return n * around;
  if (unit === 'ex' || unit === 'ch') return n * around / 2;
  return unit in UNITS ? n * UNITS[unit]! : undefined;
}
function letterSize(value: string, around: number): number | undefined {
  if (/^(?:inherit|unset|revert|revert-layer)$/.test(value)) return around;
  if (value === 'smaller' || value === 'larger') return around * (value === 'smaller' ? 0.83 : 1.2);
  if (/^(?:initial|medium|(?:x{1,2}-)?small|(?:x{1,3}-)?large)$/.test(value)) return 16;
  const size = length(value, around);
  return size !== undefined && size < 0 ? undefined : size;
}

/** Names of white, of what looks like it, and of black. */
const NAMES: Record<string, string> = { white: 'ffffff', snow: 'fffafa', ivory: 'fffff0', floralwhite: 'fffaf0', ghostwhite: 'f8f8ff', mintcream: 'f5fffa', azure: 'f0ffff', aliceblue: 'f0f8ff', honeydew: 'f0fff0', seashell: 'fff5ee', whitesmoke: 'f5f5f5', black: '000000' };
function colourOf(name: string): Colour | 'none' | undefined {
  if (name === 'transparent') return 'none';
  const value = Object.hasOwn(NAMES, name) ? NAMES[name]! : name;
  const [, hex] = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value) ?? [];
  if (hex) {
    const [red, green, blue, seen = 255] = (hex.length < 6 ? [...hex].map((one) => one + one) : hex.match(/../g)!).map((one) => Number.parseInt(one, 16));
    return seen < 20 ? 'none' : [red!, green!, blue!];
  }
  const [, red, green, blue, seen] = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]{1,10}%?))?\s*\)$/.exec(value) ?? [];
  if (!red) return undefined;
  return seen !== undefined && Number.parseFloat(seen) < (seen.endsWith('%') ? 8 : 0.08) ? 'none' : [Number(red), Number(green), Number(blue)];
}

const KEYWORD = /^(?:inherit|initial|unset|revert|revert-layer)$/;
/** What a browser would take as a value. Another one is passed over, and the one before it stays. */
const VALID: Record<string, (value: string) => boolean> = {
  display: (value) => KEYWORD.test(value) || /^(?:none|contents|inline|block|flow-root|list-item|(?:inline-)?(?:block|flex|grid|table)|table-[a-z-]{3,20}|-webkit-(?:inline-)?(?:box|flex))$/.test(value),
  visibility: (value) => KEYWORD.test(value) || /^(?:visible|hidden|collapse)$/.test(value),
  opacity: (value) => KEYWORD.test(value) || /^[+-]?(?:\d{1,9}(?:\.\d{0,20})?|\.\d{1,20})%?$/.test(value),
  'font-size': (value) => letterSize(value, 16) !== undefined,
};
for (const name of ['overflow', 'overflow-x', 'overflow-y', 'height', 'max-height', 'width', 'max-width', 'min-height', 'min-width', 'padding', 'padding-top', 'padding-bottom', 'left', 'right', 'top', 'bottom', 'margin-left', 'margin-top',
  'text-indent', 'clip', 'clip-path', 'transform', 'color', '-webkit-text-fill-color', 'background-color']) VALID[name] = (value) => value !== '';

/** The last word on each thing, unless an earlier one is marked as important. */
export function declared(style: string, cleaned = false) {
  const found = new Map<string, { value: string; strong: boolean }>();
  for (const piece of (cleaned ? style : clean(style)).split(';')) {
    const at = piece.indexOf(':');
    if (at < 0) continue;
    let name = piece.slice(0, at).trim().toLowerCase();
    let value = piece.slice(at + 1, at + 500).trim().toLowerCase();
    const strong = /!\s{0,9}important$/.test(value);
    if (strong) value = value.slice(0, value.lastIndexOf('!')).trim();
    if (name === 'font') {
      // Its size is the last thing before the name of the typeface, perhaps with the height of a line behind it.
      const size = value.split(/\s+/).map((word) => word.split('/')[0]!).find((word) => letterSize(word, 16) !== undefined && !/^[1-9]\d{0,3}$|^(?:inherit|initial|unset|revert)/.test(word));
      if (!size) continue;
      [name, value] = ['font-size', size];
    } else if (name === 'background') {
      name = 'background-color';
      if (!/url\(|gradient\(|image/.test(value)) value = value.split(/\s+(?![^(]{0,100}\))/).find((word) => colourOf(word)) ?? (value === 'none' ? '' : value);
    }
    if (!VALID[name]?.(value) || (found.get(name)?.strong && !strong)) continue;
    found.set(name, { value, strong });
  }
  return { get: (name: string) => found.get(name)?.value };
}
type Style = ReturnType<typeof declared>;

type Shown = 'display' | 'visibility' | 'font-size' | 'opacity' | 'box';
/** What the style sheets of a page say, by the names of elements, classes and IDs. Which rule wins only a browser can tell. */
export interface Sheets {
  /** Their text is hidden, or made too small. */
  hide: Set<string>; small: Set<string>;
  /** Something is said that can make hidden text visible, perhaps only on another screen. */
  show: Map<string, Set<Shown>>;
  colours: Map<string, { colour?: Colour | 'none'; coloured: boolean; back?: Colour; backed: boolean }>;
}
const SIDES = ['height', 'max-height', 'width', 'max-width'];
const OVERFLOWS = ['overflow', 'overflow-x', 'overflow-y'];

/** What a rule can make visible that was hidden elsewhere. */
function shows(style: Style): Shown[] {
  const [display, visibility, size, opacity] = ['display', 'visibility', 'font-size', 'opacity'].map((name) => style.get(name));
  return [
    ...(display && display !== 'none' ? ['display' as const] : []), ...(visibility && !/hidden|collapse/.test(visibility) ? ['visibility' as const] : []),
    ...(size && letterSize(size, 16) !== 0 ? ['font-size' as const] : []), ...(opacity && Number.parseFloat(opacity) !== 0 ? ['opacity' as const] : []),
    ...(SIDES.some((side) => style.get(side) && !((px(style, side) ?? 2) <= 1)) || OVERFLOWS.some((side) => style.get(side) && !/hidden|clip/.test(style.get(side)!)) ? ['box' as const] : []),
  ];
}

export function sheetsOf(css: string): Sheets {
  const sheets: Sheets = { hide: new Set(), small: new Set(), show: new Map(), colours: new Map() };
  const all = clean(css);
  // How far what stands inside counts. 1: only on another screen or on paper. 2: these are no rules for elements.
  const inside: number[] = [];
  let names: string | undefined;
  // What follows the last bracket is no rule, and looking through it for another one would take long.
  for (const [, text, sign] of all.slice(0, Math.max(all.lastIndexOf('{'), all.lastIndexOf('}')) + 1).matchAll(/([^{}]*)([{}])/g)) {
    if (sign === '{') {
      const head = text!.slice(text!.lastIndexOf(';') + 1).replaceAll('<!--', ' ').replaceAll('-->', ' ').trim();
      names = head.startsWith('@') ? undefined : head;
      const own = /^@(?:font-face|[a-z-]{0,9}keyframes|page)/i.test(head) ? 2 : /^@media\b.{0,300}(?:width|height|prefers|orientation|resolution|ratio|print)/is.test(head) ? 1 : 0;
      inside.push(Math.max(own, inside.at(-1) ?? 0));
      continue;
    }
    const counts = inside.pop();
    if (names === undefined || counts === 2) continue;
    const style = declared(text!, true);
    const shown = shows(style);
    const look = counts ? PLAIN : lookOf('DIV', style, PLAIN);
    const into = look.gone || !look.shown || look.unsure ? sheets.hide : look.size >= TINY ? undefined : sheets.small;
    const [colour, back] = counts ? [] : [style.get('-webkit-text-fill-color') ?? style.get('color'), style.get('background-color')];
    if (into || shown.length || colour || back) for (const one of names.slice(0, 20_000).split(',')) {
      const parts = one.trim().split(/[\s>+~]+/);
      const last = parts.at(-1)!.replace(/^:root(?![\w-])/i, 'html');
      if (/:(?:hover|focus|active|visited|:|before|after)/.test(last)) continue;
      const name = last.includes(':not') ? undefined : /[.#][\w-]{1,200}/.exec(last)?.[0] ?? /^[a-z][a-z0-9]{0,20}/i.exec(last)?.[0]?.toUpperCase();
      if (name) into?.add(name);
      if (shown.length) { const key = name ?? '*'; const had = sheets.show.get(key) ?? new Set(); for (const what of shown) had.add(what); sheets.show.set(key, had); }
      // The colour of a link in a button says nothing about other links.
      if (name && parts.length === 1 && (colour || back)) {
        const had = sheets.colours.get(name) ?? { coloured: false, backed: false };
        if (colour && !KEYWORD.test(colour)) [had.colour, had.coloured] = [colourOf(colour), true];
        const ground = back && colourOf(back);
        if (back && ground !== 'none') [had.back, had.backed] = [ground || undefined, true];
        sheets.colours.set(name, had);
      }
    }
    names = undefined;
  }
  return sheets;
}

/** Percentages count from the page, which is about this wide. */
const PAGE = 1_000;
const px = (style: Style, name: string) => { const value = style.get(name); return value === undefined ? undefined : length(value, value.endsWith('%') ? PAGE : 16); };

/** How something looks whose surroundings look like `around`. */
export function lookOf(name: string, style: Style, around: Look, attribute: (name: string) => string | null | undefined = () => undefined, sheets?: Sheets): Look {
  const look = { ...around };
  const own = [name, ...(attribute('class') ?? '').split(/\s+/).map((one) => `.${one.replace(/[^\w-]/g, '_')}`), `#${attribute('id') ?? ''}`];
  /** Hidden, unless a rule in a style sheet may show it again. Then nobody can tell, and it stays. */
  const hides = (what: Shown) => { const back = Boolean(sheets?.show.size) && [...own, '*'].some((one) => sheets!.show.get(one)?.has(what)); if (back) look.unsure = true; return !back; };
  let coloured = false;
  if (sheets) {
    if (own.some((one) => sheets.hide.has(one))) look.unsure = true;
    if (own.some((one) => sheets.small.has(one))) look.size = Number.NaN;
    for (const said of sheets.colours.size ? own.flatMap((one) => sheets.colours.get(one) ?? []) : []) {
      if (said.coloured) [look.colour, coloured] = [said.colour, true];
      if (said.backed) look.back = said.back;
    }
  }
  const display = style.get('display') ?? (typeof attribute('hidden') === 'string' ? 'none' : undefined);
  if (display === 'none' && hides('display')) look.gone = true;
  const seen = style.get('visibility');
  if (seen === 'hidden' || seen === 'collapse') look.shown = false;
  else if (seen === 'visible' || seen === 'initial') look.shown = true;
  if (!look.shown && !hides('visibility')) look.shown = true;
  const clear = style.get('opacity');
  if (clear && !KEYWORD.test(clear)) {
    look.clear *= Math.max(0, Math.min(1, Number.parseFloat(clear) / (clear.endsWith('%') ? 100 : 1)));
    if (look.clear === 0) { if (hides('opacity')) look.gone = true; else look.clear = around.clear; }
    else if (look.clear < 0.15) look.unsure = true;
  }

  // Some programs start with letters of the usual size in a table, whatever stands around it.
  if (name === 'TABLE' && !(look.size >= TINY)) look.size = Number.NaN;
  if (name === 'FONT' && attribute('size')) look.size = 16;
  const size = style.get('font-size');
  if (size) look.size = letterSize(size, around.size) ?? look.size;
  // Text inside can have its own size again, so this doubt ends where that is said.
  if (look.size < TINY && [...own, '*'].some((one) => sheets?.show.get(one)?.has('font-size'))) look.size = Number.NaN;

  if (OVERFLOWS.some((side) => /hidden|clip/.test(style.get(side) ?? '')) && SIDES.some((side) => (px(style, side) ?? 2) <= 1)) {
    // Such a box shows nothing, if it is a box and nothing else gives it room.
    const box = BLOCKS.has(name) || /block|flex|grid/.test(display ?? '');
    const none = SIDES.some((side) => px(style, side) === 0 || (!style.get(side)?.endsWith('%') && (px(style, side) ?? 2) <= 1));
    if (none && box && !TABLES.has(name) && !['min-height', 'min-width', 'padding', 'padding-top', 'padding-bottom'].some((side) => px(style, side) !== 0 && style.get(side))) { if (hides('box')) look.gone = true; } else look.unsure = true;
  }
  const away = ['left', 'right', 'top', 'bottom', 'margin-left', 'margin-top', 'text-indent'].some((side) => Math.abs(px(style, side) ?? 0) > 900);
  const cut = /rect\((?:[\s,]*[01](?:px)?){4}\s*\)/.test(style.get('clip') ?? '') || !/^(?:none|)$|^(?:inherit|initial|unset)/.test(style.get('clip-path') ?? '') || /scale[xy]?\(\s*0(?:\.0*)?\s*[,)]/.test(style.get('transform') ?? '');
  if (away || cut) look.unsure = true;

  const back = style.get('background-color') ?? attribute('bgcolor')?.trim().toLowerCase();
  if (attribute('background')) look.back = undefined;
  if (back) { const colour = colourOf(back); if (colour !== 'none') look.back = colour; }
  const ink = style.get('-webkit-text-fill-color') ?? style.get('color') ?? (name === 'FONT' ? attribute('color') : name === 'BODY' ? attribute('text') : undefined)?.trim().toLowerCase();
  if (ink && !KEYWORD.test(ink)) look.colour = colourOf(ink);
  else if (name === 'A' && !ink && !coloured) look.colour = [0, 0, 238];
  return look;
}

/** Whether a person sees text that looks like this. */
export function sight({ gone, shown, size, unsure, colour, back }: Look): 'seen' | 'hidden' | 'unsure' {
  if (gone || !shown || size === 0) return 'hidden';
  const same = colour === 'none' || (colour && back && colour.reduce((sum, part, at) => sum + Math.abs(part - back[at]!), 0) <= 30);
  return unsure || same || !(size >= TINY) ? 'unsure' : 'seen';
}
