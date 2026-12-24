import { LumenError } from '../errors';
import { comment, day, known, linked, notRead, oneLine, property, unread } from './file-about';
import { RAW_MAX_TEXT } from './raw-types';
import type { Parts } from './slides-parse';
import { decodePart, down, everyTag, readXml, type Tag, type TakeRow, tagsIn, wordsIn } from './xml-tree';

/** Content that is not part of what a person reads: programs, form fields, deleted text, and lists of headings that stand in the text again. */
const LEFT_OUT = new Set([
  'scripts', 'event-listeners', 'forms', 'tracked-changes', 'sequence-decls', 'variable-decls', 'user-field-decls', 'dde-connection-decls',
  'table-of-content', 'alphabetical-index', 'illustration-index', 'table-index', 'object-index', 'user-index',
  'ruby-text', 'annotation-end', 'binary-data', 'math', 'shapes', 'named-expressions', 'database-ranges', 'content-validations', 'calculation-settings',
]);
/** What is not even kept while a file is opened, so that a million deleted words take no room from the others. */
const WITHOUT = new Set([...LEFT_OUT].filter((name) => name !== 'shapes'));
const COLUMNS = 100;
export const value = (tag: Tag | undefined, name: string) => tag?.attributes.get(name) ?? '';
export const count = (tag: Tag, name: string, most: number) => Math.min(most, Math.max(1, Number.parseInt(value(tag, name), 10) || 1));

export interface OpenDocument { /** Whether more follows behind what was read. */ cut: boolean; body: Tag; styles: Tag[]; about: [string, string | undefined][] }

const hiddenSection = (tag: Tag) => tag.name === 'section' && (value(tag, 'display') === 'none' || (value(tag, 'display') === 'condition' && value(tag, 'is-hidden') === 'true'));

/** Opens the parts that every OpenDocument file has. `kind` is what its body must hold. */
export function openDocument(parts: Parts, kind: 'text' | 'spreadsheet' | 'presentation', rows?: (row: Tag, around: readonly Tag[], styles: Tag[]) => boolean): OpenDocument {
  const part = (name: string, take?: TakeRow) => { const bytes = parts.get(name); return bytes && readXml(decodePart(bytes()), { rows: take, without: (tag) => WITHOUT.has(tag.name) || hiddenSection(tag) }); };
  // With a password only the list of parts can be read.
  if (parts.has('encrypted-package') || !everyTag(part('META-INF/manifest.xml'), 'encryption-data').next().done) throw new LumenError('data_file_locked');
  // These only add to the text, so a damaged one does not cost it.
  const missing: string[] = [];
  const extra = (name: string) => { try { return part(name); } catch { missing.push(`${name} (damaged)`); return undefined; } };
  const styles = extra('styles.xml');
  const all = (content: Tag) => [content, styles].filter((tag) => tag !== undefined);
  const content = part('content.xml', rows && ((row, around) => rows(row, around, all(around[0]!))));
  const body = down(content, 'body', kind);
  if (!content || !body) throw new LumenError('data_file_invalid');
  const meta = down(extra('meta.xml'), 'meta');
  const one = (name: string) => wordsIn(down(meta, name));
  return {
    cut: Boolean(content.cut), body, styles: all(content),
    about: [
      ...known({
        title: one('title'), about: [one('subject'), one('description')].filter(Boolean).join('. '), keywords: tagsIn(meta, 'keyword').map(wordsIn).join(', '),
        author: one('initial-creator'), last: one('creator'), created: day(one('creation-date')), changed: day(one('date')),
      }),
      ...(missing.length ? [notRead(missing)] : []),
      ...tagsIn(meta, 'user-defined').slice(0, 30).map((item) => property(value(item, 'name'), wordsIn(item))),
    ],
  };
}

/**
 * Whether a style hides its words, or shows them, or leaves that to what is around it. It follows the style that one is based on.
 * One name can stand for a paragraph and for letters, and each file has its own. `root` is the file the text stands in.
 */
function hiding(root: Tag | undefined, styles: Tag[]) {
  const found = new Map<string, Tag>(), known = new Map<string, boolean | undefined>();
  const keyOf = (family: string, name: string) => `${family}/${name}`;
  for (const style of [down(root, 'automatic-styles'), ...styles.map((file) => down(file, 'styles'))].flatMap((place) => tagsIn(place, 'style'))) {
    const key = keyOf(value(style, 'family'), value(style, 'name'));
    if (!found.has(key)) found.set(key, style);
  }
  return (family: string, name: string) => {
    const first = keyOf(family, name);
    if (known.has(first)) return known.get(first);
    const way = new Set<string>();
    let says: boolean | undefined;
    for (let key = first; !way.has(key);) {
      way.add(key);
      if (known.has(key)) { says = known.get(key); break; }
      const style = found.get(key), text = down(style, 'text-properties'), display = value(text, 'display');
      if (display) { says = display === 'none' || (display === 'condition' && value(text, 'condition') === 'none'); break; }
      if (!style || !value(style, 'parent-style-name')) break;
      key = keyOf(family, value(style, 'parent-style-name'));
    }
    for (const key of way) known.set(key, says);
    return says;
  };
}

type Level = { from: number } | null;
/** For every list style, the levels that count. The others have a mark. */
function numbered(styles: Tag[]) {
  const found = new Map<string, Map<number, Level>>();
  for (const style of styles.flatMap((root) => [...tagsIn(down(root, 'automatic-styles'), 'list-style'), ...tagsIn(down(root, 'styles'), 'list-style')])) {
    const levels = tagsIn(style).map((level): [number, Level] => [Number(value(level, 'level')) || 1, level.name === 'list-level-style-number' && value(level, 'num-format') ? { from: Number(value(level, 'start-value')) || 1 } : null]);
    if (!found.has(value(style, 'name'))) found.set(value(style, 'name'), new Map(levels));
  }
  return found;
}

interface List { style: string; level: number }
/** Said when a file goes on behind the most that is read of any. */
export const TOO_LONG = 'the end of the file, which is too long';
/** What can stand between a table and its rows. */
export const ROW_GROUPS = new Set(['table-rows', 'table-header-rows', 'table-row-group']);

/** What stands beside a paragraph rather than in it. */
interface Beside { notes: string[]; blocks: string[] }

/** Turns the content of any OpenDocument file into text. */
export class OpenText {
  private readonly lists;
  /** The last number of each list, for one that goes on after other text. */
  private readonly last = new Map<string, number>();
  /** What was read so far. Behind the most that is kept, nothing more is. */
  length = 0;
  /** What the styles of the file say in which the text stands. */
  private hides;
  private readonly left = new Set<string>();
  private pictures = 0;
  private objects = 0;

  constructor(private readonly document: Pick<OpenDocument, 'styles'>) {
    this.lists = numbered(document.styles);
    this.hides = hiding(document.styles[0], document.styles);
  }
  /** What stands at the edge of a page has the styles of its own file. */
  from(root: Tag) { this.hides = hiding(root, this.document.styles); }
  /** Names something that is not in the text. */
  miss(what: string) { this.left.add(what); }

  /** What was passed over in the text. */
  get about(): [string, string][] { const left = [...this.left, ...unread(this.pictures, this.objects)]; return left.length ? [notRead(left)] : []; }
  private hidden(tag: Tag): boolean {
    if (!hiddenSection(tag)) return false;
    this.unseen(tag);
    return true;
  }
  private unseen(tag: Tag) { if (wordsIn(tag).trim()) this.left.add('hidden text'); }
  /** A mark anywhere in a paragraph can hide all of it. */
  private gone(tag: Tag): boolean {
    return tagsIn(tag).some((item) => (item.name === 'hidden-paragraph' && value(item, 'is-hidden') === 'true') || ((item.name === 'span' || item.name === 'a') && this.gone(item)));
  }

  /** The words of a paragraph, as they are shown. In one that is `off`, only letters with a style of their own can be seen. */
  private words(tag: Tag, beside: Beside, off = false): string {
    let text = '';
    for (const item of tag.inside) {
      if (typeof item === 'string') {
        if (!off) text += item.replace(/[ \t\r\n]+/g, ' ');
        else if (item.trim()) this.left.add('hidden text');
        continue;
      }
      if (LEFT_OUT.has(item.name) || item.name === 'hidden-paragraph') continue;
      if (item.name === 'span') { text += this.words(item, beside, this.hides('text', value(item, 'style-name')) ?? off); continue; }
      if (item.name === 'p' || item.name === 'h') {
        const words = this.words(item, beside, this.hides('paragraph', value(item, 'style-name')) ?? off);
        text += `${text && '\n'}${words}`;
        continue;
      }
      if (off && item.name === 'a') { text += this.words(item, beside, off); continue; }
      if (off || (item.name === 'hidden-text' && value(item, 'is-hidden') === 'true')) { this.unseen(item); continue; }
      if (item.name === 's') text += ' '.repeat(count(item, 'c', 100));
      else if (item.name === 'tab') text += '\t';
      else if (item.name === 'line-break') text += '\n';
      else if (item.name === 'a') text += linked(this.words(item, beside), value(item, 'href'));
      else if (item.name === 'note') {
        const mark = wordsIn(down(item, 'note-citation')).trim() || '*';
        text += `[${mark}]`;
        beside.notes.push(`[${mark}] ${oneLine(this.blocks(down(item, 'note-body')).join('\n'))}`);
      } else if (item.name === 'annotation') beside.notes.push(...this.comment(item));
      else if (BLOCKS.has(item.name)) beside.blocks.push(...this.block(item));
      else text += this.words(item, beside);
    }
    return text;
  }

  comment(tag: Tag, place = '') {
    const words = tagsIn(tag).filter((item) => item.name === 'p' || item.name === 'list').flatMap((item) => this.block(item)).join('\n');
    return comment(words, place, wordsIn(down(tag, 'creator')) || value(tag, 'creator'), day(wordsIn(down(tag, 'date')) || value(tag, 'date')));
  }

  private paragraph(tag: Tag, before = '') {
    if (this.gone(tag)) { this.unseen(tag); return []; }
    const beside: Beside = { notes: [], blocks: [] };
    const text = this.words(tag, beside, this.hides('paragraph', value(tag, 'style-name')) ?? false).trim();
    this.length += text.length;
    return [...(text ? [before + (before ? oneLine(text) : text)] : []), ...beside.notes, ...beside.blocks];
  }

  private list(tag: Tag, outer?: List): string[] {
    const list: List = { style: value(tag, 'style-name') || outer?.style || '', level: (outer?.level ?? 0) + 1 };
    const level = this.lists.get(list.style)?.get(list.level);
    const place = `${list.style}/${list.level}`;
    let number = level ? (value(tag, 'continue-numbering') === 'true' && this.last.get(place)) || level.from - 1 : 0;
    const lines: string[] = [];
    for (const item of tagsIn(tag)) {
      if (item.name !== 'list-item' && item.name !== 'list-header') continue;
      let mark = '';
      const start = Number.parseInt(value(item, 'start-value'), 10);
      for (const part of tagsIn(item)) {
        if (part.name === 'list') { lines.push(...this.list(part, list).map((line) => line.startsWith('#') ? line : `  ${line}`)); continue; }
        for (const block of this.block(part)) {
          // Programs keep numbered headings in lists. A heading needs no other mark.
          if (part.name === 'h') { lines.push(block); continue; }
          if (!mark && item.name === 'list-item') {
            if (level) number = start || number + 1;
            mark = level ? `${number}. ` : '- ';
            lines.push(mark + block.replaceAll('\n', '\n  '));
          } else lines.push(`  ${block.replaceAll('\n', '\n  ')}`);
        }
      }
    }
    if (level) this.last.set(place, number);
    return lines;
  }

  /** Whether a table went on to the right of what is read. */
  wide = false;
  /** The cells of one row, without the empty ones at its end. */
  cells(row: Tag, read = (cell: Tag, _column: number) => oneLine(this.blocks(cell).join('\n'))) {
    const cells: string[] = [];
    let empty = 0, column = 0;
    for (const cell of tagsIn(row)) {
      if (cell.name !== 'table-cell' && cell.name !== 'covered-table-cell') continue;
      if (cell.name === 'covered-table-cell' && wordsIn(cell).trim()) this.left.add('text under merged cells');
      const text = cell.name === 'table-cell' ? read(cell, column).replaceAll('\t', ' ') : '';
      const times = count(cell, 'number-columns-repeated', 2 ** 14);
      column += times;
      if (!text) { empty += times; continue; }
      if (cells.length + empty + times > COLUMNS) this.wide = true;
      // The cells behind are still looked at, because of their comments.
      if (cells.length + empty >= COLUMNS) { empty += times; continue; }
      for (; empty && cells.length < COLUMNS; empty -= 1) cells.push('');
      for (let at = 0; at < times && cells.length < COLUMNS; at += 1) cells.push(text);
      empty = 0;
    }
    return cells;
  }

  /** Every row of a table, also those in groups. */
  *rows(table: Tag): Generator<Tag> {
    for (const item of tagsIn(table)) {
      if (item.name === 'table-row') yield item;
      else if (ROW_GROUPS.has(item.name)) yield* this.rows(item);
    }
  }

  /** One thing that stands on its own, as one or more texts. */
  block(tag: Tag): string[] {
    if (LEFT_OUT.has(tag.name) || this.length > RAW_MAX_TEXT || this.hidden(tag)) return [];
    if (tag.name === 'h') return this.paragraph(tag, `${'#'.repeat(count(tag, 'outline-level', 6))} `);
    if (tag.name === 'p') return this.paragraph(tag);
    if (tag.name === 'list') { const lines = this.list(tag); return lines.length ? [lines.join('\n')] : []; }
    if (tag.name === 'table') {
      const rows = [...this.rows(tag)].map((row) => this.cells(row).join('\t')).filter(Boolean);
      if (this.wide) { this.left.add('the columns of a table after the first 100'); this.wide = false; }
      return rows.length ? [rows.join('\n')] : [];
    }
    if (tag.name === 'annotation') return this.comment(tag);
    if (tag.name === 'frame') {
      // The picture beside a table, a text or an object only shows the same again.
      const holds = (...names: string[]) => tagsIn(tag).some(({ name }) => names.includes(name));
      if (holds('object', 'object-ole', 'plugin', 'applet')) this.objects += 1;
      else if (holds('image') && !holds('table', 'text-box') && !wordsIn(down(tag, 'desc')).trim() && !wordsIn(down(tag, 'title')).trim()) this.pictures += 1;
    }
    // What somebody wrote about a picture for a person who cannot see it.
    if (tag.name === 'desc' || tag.name === 'title') { const text = oneLine(wordsIn(tag)); return text ? [`Picture: ${text}`] : []; }
    return this.blocks(tag);
  }

  blocks(tag: Tag | undefined): string[] {
    // The title of a picture counts when nobody described it.
    const described = Boolean(wordsIn(down(tag, 'desc')).trim());
    return tagsIn(tag).flatMap((item) => described && item.name === 'title' ? [] : this.block(item));
  }
}
/** Things that can stand in a paragraph and hold paragraphs of their own. */
const BLOCKS = new Set(['frame', 'text-box', 'custom-shape', 'rect', 'ellipse', 'circle', 'line', 'polyline', 'polygon', 'path', 'connector', 'caption', 'g', 'table', 'list']);
