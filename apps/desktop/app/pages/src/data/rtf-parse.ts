import { LumenError } from '../errors';
import { comment, known, linked, notRead, oneLine, property, unread, withAbout } from './file-about';
import { decodePage, fromOldFont, type OldFont, oldFont } from './old-letters';
import { RAW_MAX_TEXT } from './raw-types';

/** Deeper than any program goes. */
const DEPTH = 5_000;
/** No font or style has a longer name. */
const NAME = 200;
/** What a font says about its letters, as the code page of Windows. 0 says nothing, and then the document decides. */
const CHARSETS: Record<number, number> = { 0: 1252, 77: 10000, 128: 932, 129: 949, 130: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250, 254: 437, 255: 850 };
const SYMBOLS = 2;
const TOKEN = /[{}]|\\(?:([a-zA-Z]{1,32})(-?\d{1,10})? ?|'([\da-fA-F]{2})|([^a-zA-Z]))|[^\\{}\r\n]+|[\r\n]+/gy;
/** Parts that are no text: tables of colors, lists and marks, old copies of what stands beside them, and entries of an index. */
const PASSED = new Set(['colortbl', 'filetbl', 'revtbl', 'listtable', 'listpicture', 'nonshppict', 'nonesttables', 'nesttableprops', 'shprslt', 'pntxta', 'pntxtb', 'bkmkstart', 'bkmkend', 'xe', 'tc', 'tcn', 'txe', 'rxe', 'falt', 'panose', 'fldtype', 'datafield', 'formfield', 'objclass', 'objname', 'objdata', 'atnid', 'atnref', 'atnicn', 'ftnsep', 'ftnsepc', 'ftncn', 'aftnsep', 'aftnsepc', 'aftncn', 'template', 'background']);
const ABOUT = new Set(['title', 'subject', 'author', 'operator', 'keywords', 'doccomm', 'company', 'manager', 'category']);
const LETTERS = new Map(Object.entries({ tab: '\t', line: '\n', emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', emspace: ' ', enspace: ' ', qmspace: ' ', nestcell: ' ', nestrow: ' ' }));

interface Font { page?: number; symbols?: boolean; name: string; old?: OldFont }
interface Sink { text: string }
/** A drawing: whether it shows a picture, and whether somebody said what is on it. */
interface Picture { shown: boolean; said: boolean }
type Kind = 'text' | 'item' | 'row';
/** A text of its own: the document, a note, a comment, a box or the top of a page. */
interface Flow { line: string; marker: string; cell: string; cells: string[]; beside: string[]; blocks: { kind: Kind; text: string }[] }
/** `part`: 1 drops what is written, 2 waits for the same text in Unicode, 3 passes over everything. */
interface State {
  font?: Font; skip: number; part: 0 | 1 | 2 | 3; place: '' | 'fonts' | 'styles' | 'about'; flow: Flow; sink?: Sink;
  hidden: boolean; deleted: boolean; table: boolean; list: boolean; level: number; outline?: number; style: number;
  link?: { to: string }; day?: Record<string, number>; shape?: { name: Sink; value: Sink }; picture?: Picture; end?: () => void;
}

const newFlow = (): Flow => ({ line: '', marker: '', cell: '', cells: [], beside: [], blocks: [] });
const two = (n = 0) => String(n).padStart(2, '0');
const dayWords = ({ yr, mo, dy }: Record<string, number>) => yr && mo && dy ? `${yr}-${two(mo)}-${two(dy)}` : '';
/** Word packs the time of a comment into one number. */
const packedDay = (n: number) => dayWords({ yr: 1900 + (n >> 20 & 511), mo: n >> 16 & 15, dy: n >> 11 & 31 });

/** The words of an RTF file: headings, lists, tables, links, notes, comments, and what it says about itself. Nothing in it is opened or run. */
export function parseRtf(bytes: Buffer) {
  const source = bytes.toString('latin1');
  const begins = source.slice(0, 100).search(/\{\\rtf/);
  // Some programs write a mark or an empty line before it.
  if (begins < 0 || /[\w{\\]/.test(source.slice(0, begins).replace('ï»¿', ''))) throw new LumenError('data_file_invalid');

  const fonts = new Map<number, Font>(), styles = new Map<number, { name: string; level?: number }>();
  const about = new Map<string, Sink>(), own: [string, Sink][] = [], edges = new Set<string>(), days: Record<string, string> = {};
  let page = 1252, first = 0, naming: Font | undefined, styling: { name: string; level?: number } | undefined, called: Sink = { text: '' }, by: Sink = { text: '' };
  const missing = new Set<string>();
  let pictures = 0, objects = 0;
  let length = 0, notes = 0, links = 0, star = false, left = 0, raw = '';
  const main = newFlow();
  let state: State = { skip: 1, part: 0, place: '', flow: main, hidden: false, deleted: false, table: false, list: false, level: 0, style: 0 };
  const outer: State[] = [];

  const put = (text: string) => {
    if (state.part) return;
    if (state.place === 'fonts') { if (naming && naming.name.length < NAME) naming.name += text; }
    else if (state.place === 'styles') { if (styling && styling.name.length < NAME) styling.name += text; }
    else if (state.sink) { if (state.sink.text.length < 20_000) state.sink.text += text; }
    else if (state.hidden && !state.place && !state.deleted) { if (text.trim()) missing.add('hidden text'); }
    else if (!state.place && !state.deleted) state.flow.line += text;
  };
  /** Letters wait until the font changes, because some take two bytes, or a letter and its accent. */
  const flush = () => {
    if (!raw) return;
    const text = raw, font = state.place ? undefined : state.font;
    raw = '';
    if (font?.symbols) { put(text.replace(/[\x80-\xff]/g, '•')); return; }
    const plain = /^[\0-\x7f]*$/.test(text) ? text : decodePage(Buffer.from(text, 'latin1'), font?.old ? 1252 : font?.page ?? page);
    put(font?.old ? fromOldFont(plain, font.old) : plain);
  };
  const add = (flow: Flow, kind: Kind, text: string) => { flow.blocks.push({ kind, text }); length += text.length + 1; };
  const paragraph = () => {
    if (state.part || state.place) return;
    if (state.sink) { state.sink.text += ' '; return; }
    const { flow } = state;
    const text = flow.line.trim();
    const marker = flow.marker.trim();
    flow.line = flow.marker = '';
    if (state.table) { if (text) flow.cell += `${flow.cell && ' '}${oneLine(text)}`; return; }
    const style = styles.get(state.style);
    const heading = state.outline ?? style?.level ?? (Number(/^heading (\d)/i.exec(style?.name ?? '')?.[1] ?? 10) - 1);
    if (text && heading >= 0 && heading < 9) add(flow, 'text', `${'#'.repeat(Math.min(6, heading + 1))} ${oneLine(text)}`);
    else if (text && (marker || state.list)) add(flow, 'item', `${'  '.repeat(state.level)}${/^[\p{L}\p{N}]+$/u.test(marker) ? `${marker}.` : /[\p{L}\p{N}]/u.test(marker) ? marker : '-'} ${text}`);
    else if (text) add(flow, 'text', text);
    for (const item of flow.beside.splice(0)) add(flow, 'text', item);
  };
  const row = (flow: Flow) => {
    while (flow.cells.length && !flow.cells.at(-1)) flow.cells.pop();
    if (flow.cells.length) add(flow, 'row', flow.cells.join('\t'));
    flow.cells = [];
    for (const item of flow.beside.splice(0)) add(flow, 'text', item);
  };
  const cell = (flow: Flow) => {
    const { table } = state;
    state.table = true;
    paragraph();
    state.table = table;
    if (flow.cells.length >= 100) { if (flow.cell.trim()) missing.add('the columns of a table after the first 100'); } else flow.cells.push(flow.cell.replaceAll('\t', ' '));
    flow.cell = '';
  };
  /** Ends a text of its own and gives it. */
  const finish = (flow: Flow) => {
    paragraph();
    if (flow.cell) cell(flow);
    row(flow);
    return flow.blocks.map(({ kind, text }, at) => `${at ? kind !== 'text' && kind === flow.blocks[at - 1]!.kind ? '\n' : '\n\n' : ''}${text}`).join('');
  };
  /** Takes what this group holds as a text of its own. */
  const apart = (take: (text: string, from: Flow) => void) => {
    const from = state.flow, flow = newFlow();
    Object.assign(state, { flow, sink: undefined, table: false, list: false, level: 0, outline: undefined, style: 0, hidden: false, part: 0, picture: undefined });
    state.end = () => { const text = finish(flow); if (text) take(text, from); };
  };
  const drawing = () => {
    const picture: Picture = state.picture = { shown: false, said: false }, { end } = state;
    state.end = () => { end?.(); if (picture.shown && !picture.said) pictures += 1; };
  };
  const collect = (sink: Sink) => { state.sink = sink; state.part = 0; return sink; };

  const word = (name: string, value: number | undefined) => {
    const marked = star;
    star = false;
    if (state.part === 3) return;
    if (state.part === 2) { if (name === 'ud') state.part = 0; return; }
    const on = value !== 0;
    const letter = LETTERS.get(name);
    if (letter) { put(letter); return; }
    if (PASSED.has(name)) { state.part = 3; return; }
    if (state.place === 'fonts') {
      if (name === 'f') fonts.set(value ?? 0, naming = { name: '' });
      else if (name === 'fcharset' && naming) { if (value === SYMBOLS) naming.symbols = true; else naming.page ??= CHARSETS[value ?? 1]; }
      else if (name === 'cpg' && naming && value) naming.page = value;
      else if (marked) state.part = 3;
      return;
    }
    if (state.place === 'styles') {
      if (name === 's') styles.set(value ?? 0, styling = { name: '' });
      else if (name === 'outlinelevel' && styling) styling.level = value;
      else if (marked) state.part = 3;
      return;
    }
    if (state.day && ['yr', 'mo', 'dy'].includes(name)) { state.day[name] = value ?? 0; return; }
    // What stands there is written in the letters of the file, whatever font its text has.
    if (state.place === 'about' && ABOUT.has(name)) { about.set(name, collect({ text: '' })); Object.assign(state, { place: '', font: undefined }); return; }
    switch (name) {
      case 'ansicpg': page = value || 1252; break;
      case 'mac': page = 10000; break;
      case 'pc': page = 437; break;
      case 'pca': page = 850; break;
      case 'deff': first = value ?? 0; break;
      case 'fonttbl': { const around = outer.at(-1); state.place = 'fonts'; state.end = () => { if (around) around.font ??= fonts.get(first); }; break; }
      case 'stylesheet': state.place = 'styles'; break;
      case 'info': state.place = 'about'; break;
      case 'creatim': case 'revtim': { const day: Record<string, number> = state.day = {}; state.end = () => { days[name] = dayWords(day); }; break; }
      case 'userprops': Object.assign(state, { part: 1, font: undefined }); break;
      case 'propname': called = collect({ text: '' }); break;
      case 'staticval': { const named = called, sink = collect({ text: '' }); state.end = () => { if (own.length < 30) own.push([named.text, sink]); }; break; }
      case 'uc': state.skip = Math.min(100, Math.max(0, value ?? 1)); break;
      case 'u': {
        const code = (value ?? 0) & 0xffff;
        // A letter of an old font keeps its place, so its accent can still be found.
        if (state.font?.old && code >= 128 && code < 256) raw += String.fromCharCode(code);
        else { flush(); put(state.font?.symbols && code >= 0xf000 && code < 0xf100 ? '•' : String.fromCharCode(code)); }
        left = state.skip;
        break;
      }
      case 'f': state.font = fonts.get(value ?? 0); break;
      case 'plain': state.font = fonts.get(first); state.hidden = state.deleted = false; break;
      case 'v': state.hidden = on; break;
      // Moved text stands at both places. The old one is as good as deleted.
      case 'deleted': case 'mvf': state.deleted = on; break;
      case 'pard': Object.assign(state, { table: false, list: false, level: 0, outline: undefined, style: 0 }); break;
      case 's': state.style = value ?? 0; break;
      case 'outlinelevel': state.outline = value; break;
      case 'ls': state.list = Boolean(value); break;
      case 'ilvl': state.level = Math.min(8, Math.max(0, value ?? 0)); break;
      case 'intbl': state.table = true; break;
      case 'par': case 'sect': case 'page': paragraph(); break;
      case 'cell': if (!state.part) cell(state.flow); break;
      case 'row': if (!state.part) row(state.flow); break;
      case 'upr': state.part = 2; break;
      case 'ud': break;
      case 'listtext': case 'pntext': { const { flow } = state, sink = collect({ text: '' }); state.end = () => { flow.marker = sink.text; }; break; }
      case 'field': state.link = { to: '' }; break;
      case 'fldinst': {
        const { link } = state, sink = collect({ text: '' });
        state.end = () => { const found = /^\s*HYPERLINK\s+(?:\\[a-z]\s+)*(?:"([^"]*)"|(\S+))/i.exec(sink.text); if (link && found) link.to = found[1] ?? found[2] ?? ''; };
        break;
      }
      case 'fldrslt': {
        const { link, flow } = state, at = flow.line.length;
        // Each one copies its paragraph, so a million of them would never end.
        if (link && !state.sink && ++links <= 5_000) state.end = () => { if (link.to && flow.line.length > at) flow.line = flow.line.slice(0, at) + linked(flow.line.slice(at), link.to); };
        break;
      }
      case 'footnote': {
        if (state.part) break;
        const mark = `[${++notes}]`;
        put(mark);
        apart((text, from) => from.beside.push(`${mark} ${oneLine(text)}`));
        break;
      }
      case 'atnauthor': by = collect({ text: '' }); break;
      case 'annotation': {
        const author = by, when: Sink = { text: '' }, day: Record<string, number> = {};
        apart((text, from) => {
          const date = dayWords(day) || (/^\d{6,10}$/.test(when.text.trim()) ? packedDay(Number(when.text)) : '');
          from.beside.push(...comment(text, author.text, date));
        });
        Object.assign(state, { day, shape: { name: when, value: when } });
        break;
      }
      case 'atndate': collect(state.shape?.name ?? { text: '' }); break;
      case 'atntime': break;
      case 'header': case 'headerl': case 'headerr': case 'headerf': case 'footer': case 'footerl': case 'footerr': case 'footerf':
        // The number of a page says nothing about the document.
        apart((text) => { if (/\p{L}{3}/u.test(text)) edges.add(`Page ${name.slice(0, 6)}: ${text.replace(/\s+/g, ' ')}`); });
        break;
      case 'pict':
        if (!state.picture) drawing();
        state.picture!.shown = true;
        state.part = 1;
        break;
      case 'shp': drawing(); break;
      // The picture of an object only shows the same again.
      case 'object': objects += 1; state.picture = { shown: true, said: true }; break;
      case 'moMath': case 'moMathPara': missing.add('formulas'); state.part = 3; break;
      case 'sp': {
        const { flow, picture } = state, shape = state.shape = { name: { text: '' }, value: { text: '' } };
        // What somebody wrote about a picture for a person who cannot see it.
        state.end = () => { const text = oneLine(shape.value.text); if (shape.name.text.trim() !== 'wzDescription' || !text) return; flow.beside.push(`Picture: ${text}`); if (picture) picture.said = true; };
        break;
      }
      case 'sn': collect(state.shape?.name ?? { text: '' }); break;
      case 'sv': collect(state.shape?.value ?? { text: '' }); break;
      case 'shptxt': case 'dptxbxtext': apart((text, from) => from.beside.push(text)); break;
      case 'shpinst': case 'shppict': case 'picprop': case 'do': case 'result': break;
      // A program marks what others may not know. That is not text for them.
      default: if (marked) state.part = 3;
    }
  };

  TOKEN.lastIndex = begins;
  for (let found = TOKEN.exec(source); found && length <= RAW_MAX_TEXT; found = TOKEN.exec(source)) {
    const [whole, name, number, hex, symbol] = found;
    if (whole === '{') {
      flush();
      left = 0;
      if (outer.length >= DEPTH) throw new LumenError('data_file_invalid');
      outer.push(state);
      state = { ...state, end: undefined };
    } else if (whole === '}') {
      flush();
      left = 0;
      if (outer.length <= 1) break;
      state.end?.();
      state = outer.pop()!;
    } else if (name) {
      const value = number === undefined ? undefined : Number(number);
      // Raw data follows, which may look like anything.
      if (name === 'bin') { flush(); TOKEN.lastIndex += Math.max(0, value ?? 0); continue; }
      if (name !== 'u' || !state.font?.old) flush();
      if (name !== 'u') left = 0;
      word(name, value);
    } else if (hex) {
      star = false;
      if (left) left -= 1;
      else if (!state.part) raw += String.fromCharCode(Number.parseInt(hex, 16));
    } else if (symbol) {
      if (symbol === '*') { star = true; continue; }
      if (left) { left -= 1; continue; }
      if ('\\{}'.includes(symbol)) { if (!state.part) raw += symbol; } else {
        flush();
        if (symbol === '\n' || symbol === '\r') paragraph();
        else if (symbol === '~') put(' ');
        else if (symbol === '_') put('-');
      }
    } else if (whole[0] !== '\r' && whole[0] !== '\n') {
      star = false;
      const text = left ? whole.slice(left) : whole;
      left = Math.max(0, left - whole.length);
      if (state.part) continue;
      // Each entry of these lists ends with this mark.
      if (state.place === 'fonts' && naming) { raw += text; flush(); if (naming.name.includes(';')) { naming.name = naming.name.split(';')[0]!.trim(); naming.old = oldFont(naming.name); naming = undefined; } }
      else if (state.place === 'styles') { raw += text; flush(); if (styling?.name.includes(';')) { styling.name = styling.name.split(';')[0]!.trim(); styling = undefined; } }
      else raw += text;
    }
  }
  flush();
  // A file that was cut off is read as far as it goes, as other programs do it.
  if (outer.length > 1 && length <= RAW_MAX_TEXT) missing.add('the end of the file, which is missing');
  while (outer.length > 1) { state.end?.(); state = outer.pop()!; }
  const text = finish(main);
  const clean = (value: string) => value.toWellFormed().replace(/[\0-\x08\x0b-\x1f\x7f]/g, '');
  const said = (name: string) => about.get(name)?.text.trim() ?? '';
  return clean(withAbout([
    ...known({ title: said('title'), about: [said('subject'), said('doccomm')].filter(Boolean).join('. '), keywords: said('keywords'), author: said('author'), last: said('operator'), created: days.creatim, changed: days.revtim }),
    ...(missing.size || pictures || objects ? [notRead([...missing, ...unread(pictures, objects)])] : []), ['Company', said('company')], ['Manager', said('manager')], ['Category', said('category')], ...own.map(([label, { text }]) => property(label.trim(), text)),
  ], text && [text, ...edges].join('\n\n')));
}
