import { posix } from 'node:path';
import { LumenError } from '../errors';
import { RAW_MAX_TEXT } from './raw-types';

/** The parts of an Office file by name. Each is unpacked when it is asked for. */
export type Parts = Map<string, () => Buffer>;
interface Piece { nodeName: string; textContent: string | null; attributes: Iterable<{ name: string; value: string }>; children: Iterable<Piece> }
interface Relation { type: string; part: string }
type Open = (part: string) => Piece;

/** The date, the number and the lines above and below stand on every slide and say nothing about one. */
const FURNITURE = new Set(['dt', 'ftr', 'hdr', 'sldNum']);
// Programs choose their own prefixes, so only the name behind one counts.
const local = (name: string) => name.slice(name.indexOf(':') + 1);
const named = (piece: Piece | undefined, name: string) => piece ? [...piece.children].filter((child) => local(child.nodeName) === name) : [];
const down = (piece: Piece | undefined, ...names: string[]) => names.reduce<Piece | undefined>((at, name) => named(at, name)[0], piece);
const value = (piece: Piece | undefined, name: string) => piece && [...piece.attributes].find((item) => item.name === name)?.value;
/** The id of another part. A slide has a plain `id` beside it. */
const link = (piece: Piece | undefined, name: string) => piece && [...piece.attributes].find((item) => item.name.includes(':') && local(item.name) === name)?.value;

/** One text can stand in a file twice, for newer and for older programs. Only one of them counts. */
function either<T>(piece: Piece, read: (piece: Piece) => T, some: (found: T) => boolean) {
  let found: T | undefined;
  for (const way of [...named(piece, 'Choice'), ...named(piece, 'Fallback')]) if (some(found = read(way))) break;
  return found;
}

function words(piece: Piece): string {
  let text = '';
  for (const child of piece.children) {
    const name = local(child.nodeName);
    if (name === 't') text += child.textContent ?? '';
    else if (name === 'br') text += '\n';
    else if (name === 'AlternateContent') text += either(child, words, Boolean) ?? '';
    else text += words(child);
  }
  return text;
}

/** Points below others stay indented. */
const paragraphs = (body: Piece | undefined) => named(body, 'p').flatMap((paragraph) => {
  const text = words(paragraph).trim();
  return text ? [`${'  '.repeat(Math.min(8, Number(value(down(paragraph, 'pPr'), 'lvl')) || 0))}${text}`] : [];
}).join('\n');

const table = (piece: Piece) => named(piece, 'tr').map((row) => named(row, 'tc').map((cell) => paragraphs(down(cell, 'txBody')).replace(/\s*\n\s*/g, ' ')).join('\t'))
  .filter((row) => row.trim()).join('\n');

/** What stands on a slide or its notes, in the order a person or a screen reader goes through it. */
function shapes(tree: Piece, diagram: (id: string) => string) {
  const found: { title: string; lines: string[] } = { title: '', lines: [] };
  const add = (text: string) => { if (text) found.lines.push(text); };
  const take = (more: typeof found) => { found.title ||= more.title; found.lines.push(...more.lines); };
  for (const child of tree.children) {
    const name = local(child.nodeName);
    if (name === 'grpSp') take(shapes(child, diagram));
    else if (name === 'AlternateContent') take(either(child, (way) => shapes(way, diagram), ({ title, lines }) => Boolean(title || lines.length)) ?? { title: '', lines: [] });
    else if (name === 'sp') {
      const place = value(down(child, 'nvSpPr', 'nvPr', 'ph'), 'type') ?? '';
      if (FURNITURE.has(place)) continue;
      const text = paragraphs(down(child, 'txBody'));
      if ((place === 'title' || place === 'ctrTitle') && !found.title) found.title = text.replace(/\s*\n\s*/g, ' ').trim();
      else add(text);
    } else if (name === 'graphicFrame') {
      const inside = down(child, 'graphic', 'graphicData');
      for (const item of named(inside, 'tbl')) add(table(item));
      const id = link(down(inside, 'relIds'), 'dm');
      if (id) add(diagram(id));
    }
  }
  return found;
}

/** What a part leads to. A place outside the file is left out, so nothing is ever fetched. */
function relations(parts: Parts, open: Open, part: string) {
  const list = posix.join(posix.dirname(part), '_rels', `${posix.basename(part)}.rels`);
  const found = new Map<string, Relation>();
  if (parts.has(list)) for (const item of named(open(list), 'Relationship')) {
    const target = value(item, 'Target');
    if (!target || value(item, 'TargetMode')?.toLowerCase() === 'external') continue;
    found.set(value(item, 'Id') ?? '', { type: value(item, 'Type')?.split('/').at(-1) ?? '', part: target.startsWith('/') ? posix.normalize(target.slice(1)) : posix.join(posix.dirname(part), target) });
  }
  return found;
}
const first = (all: Map<string, Relation>, type: string) => [...all.values()].find((item) => item.type === type)?.part;

const visual = new Set(['pic', 'blip', 'chart', 'chartEx', 'oleObj', 'videoFile', 'video', 'media', 'relIds']);
function hasVisual(piece: Piece): boolean {
  if (visual.has(local(piece.nodeName))) return true;
  for (const child of piece.children) if (hasVisual(child)) return true;
  return false;
}

/** The words of a PowerPoint file, slide by slide as it is shown: the title, texts, tables and what the speaker noted. */
export async function parseSlides(parts: Parts) {
  const { DOMParser } = await import('linkedom');
  const open: Open = (part) => {
    const root = parts.has(part) && new DOMParser().parseFromString(new TextDecoder().decode(parts.get(part)!()), 'text/xml').documentElement;
    if (!root) throw new LumenError('data_file_invalid');
    return root as unknown as Piece;
  };
  const start = first(relations(parts, open, ''), 'officeDocument');
  if (!start) throw new LumenError('data_file_invalid');
  const show = open(start);
  // Another kind of Office file under this name would seem to be an empty presentation.
  if (local(show.nodeName) !== 'presentation') throw new LumenError('data_file_invalid');
  const deck = relations(parts, open, start);
  const seen = new Set<string>();
  const readSlide = (part: string, number: number) => {
    const slide = open(part);
    if (local(slide.nodeName) !== 'sld' || !down(slide, 'cSld', 'spTree')) throw new LumenError('data_file_invalid');
    const linked = relations(parts, open, part);
    const diagram = (id: string) => {
      const data = linked.get(id)?.part;
      return data && parts.has(data) ? named(down(open(data), 'ptLst'), 'pt').map((point) => paragraphs(down(point, 't'))).filter(Boolean).join('\n') : '';
    };
    const read = (piece: Piece) => { const tree = down(piece, 'cSld', 'spTree'); return tree ? shapes(tree, diagram) : { title: '', lines: [] }; };
    const { title, lines } = read(slide);
    const page = first(linked, 'notesSlide');
    const notes = page && parts.has(page) ? read(open(page)).lines.join('\n') : '';
    if (notes) lines.push(`Notes: ${notes}`);
    if (!title && !lines.length) return hasVisual(slide) ? '' : undefined;
    const hidden = ['0', 'false'].includes(value(slide, 'show') ?? '') ? ' (hidden)' : '';
    return [`Slide ${number}${hidden}${title && `: ${title}`}`, ...lines].join('\n');
  };
  const items = named(down(show, 'sldIdLst'), 'sldId');
  const ends: [number, number][] = [];
  const missing: [number, number][] = [];
  let text = '';
  let invalid = false;
  for (const [index, item] of items.entries()) {
    const number = index + 1;
    const part = deck.get(link(item, 'id') ?? '')?.part;
    if (part && seen.has(part)) continue;
    let words: string | undefined = '';
    try {
      if (!part) throw new LumenError('data_file_invalid');
      seen.add(part);
      words = readSlide(part, number);
    } catch (error) {
      if (!(error instanceof LumenError && error.code === 'data_file_invalid')) throw error;
      invalid = true;
    }
    if (words === undefined) continue;
    if (!words || text.length >= RAW_MAX_TEXT) {
      const last = missing.at(-1);
      if (last && last[1] === index) last[1] = number;
      else missing.push([number, number]);
      continue;
    }
    text += (text ? '\n\n' : '') + words;
    ends.push([number, text.length]);
  }
  if (!text && invalid) throw new LumenError('data_file_invalid');
  return { text: text.slice(0, RAW_MAX_TEXT), slides: { ends, missing } };
}
