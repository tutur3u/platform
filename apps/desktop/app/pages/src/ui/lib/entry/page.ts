import { getSchema, type JSONContent, Node } from '@tiptap/core';
import { Node as PageNode, type Schema } from '@tiptap/pm/model';
import { extensions as noteExtensions, keeps, toMarkdown } from '../../routes/notes/format';
import { readBlock } from './block';
import { oneBreak, origins, usualBreak } from './line-breaks';

/** A block, kept as its own text. How it looks and is edited is added where it is shown. */
export const BlockNode = Node.create({
  name: 'entryBlock', group: 'block', atom: true, selectable: true, draggable: true, isolating: true,
  addAttributes: () => ({ raw: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-entry-block]', getAttrs: (element) => ({ raw: element.getAttribute('data-entry-block') ?? '' }) }],
  renderHTML: ({ node }) => ['div', { 'data-entry-block': String(node.attrs.raw) }],
  renderText: ({ node }) => String(node.attrs.raw),
});

/** Text the page has no way to format, such as footnotes. It is shown and edited as it was written, never changed or dropped. */
export const WrittenNode = Node.create({
  name: 'entryWritten', group: 'block', atom: true, selectable: true, draggable: true, isolating: true,
  addAttributes: () => ({ raw: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-entry-written]', getAttrs: (element) => ({ raw: element.getAttribute('data-entry-written') ?? '' }) }],
  renderHTML: ({ node }) => ['div', { 'data-entry-written': String(node.attrs.raw) }],
  renderText: ({ node }) => String(node.attrs.raw),
});

export const pageExtensions = () => [...noteExtensions(), BlockNode, WrittenNode];

let shared: { schema: Schema; lexer: (text: string) => { type: string; raw: string }[]; parse: (text: string) => JSONContent } | undefined;
async function tools() {
  if (shared) return shared;
  const { MarkdownManager } = await import('@tiptap/markdown');
  const manager = new MarkdownManager({ extensions: noteExtensions() });
  return shared = { schema: getSchema(pageExtensions()), lexer: (text) => manager.instance.lexer(text), parse: (text) => manager.parse(text) };
}

/** One part of the text as it was read: its own characters and the space after it. */
interface Chunk { own: string; gap: string; type: string; key: string }
export interface OpenPage {
  content: JSONContent;
  /** Takes the page as the editor made it. False when it would not give back the very same text, and must not be used. */
  start: (page: PageNode) => boolean;
  /** The page as text. Every part that was not changed is written exactly as it was read. */
  write: (page: PageNode) => string;
}

const writtenAs = (raw: string): JSONContent => ({ type: 'entryWritten', attrs: { raw } });
const isBlank = (node: PageNode) => node.type.name === 'paragraph' && !node.childCount;
/** What a line starts with takes one space at most: the rest of the line can then be read in one way only. */
export const FRONT = /^---\n(?=[\w-]+:)(?:(?:[\w-]+:|[ \t]|- |#).*\n|\n)*?---[ \t]*(?=\n|$)/;
/** Which columns of a table are set to a side. */
const sides = (text: string) => text.split('\n').filter((line) => /^[\s>:|-]+$/.test(line) && line.includes('|') && line.includes('-')).map((line) => line.replace(/-+/g, '-').replace(/^[\s>|]+|[\s|]+$|\s+/g, '')).join('\n');

/** Reads a text as a page, or null when the page could not give the same text back. Such a text is edited as it is written. */
export async function openPage(source: string): Promise<OpenPage | null> {
  const { schema, lexer, parse } = await tools();
  /** The form the editor gives a node, with every default filled in, so the same node is always the same text. */
  const keyOf = (node: JSONContent) => JSON.stringify(PageNode.fromJSON(schema, node).toJSON());
  const text = oneBreak(source);
  const origin = origins(source);
  const eol = usualBreak(source);
  const name = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
  const targets = new Set([...text.matchAll(/^ {0,3}\[([^\]\n]+)\]:/gm)].map((found) => name(found[1]!)));
  const chunks: Chunk[] = [];
  const nodes: JSONContent[] = [];

  /** A part as the page can hold it. Whatever the page would not write back whole stays as it is written. */
  const read = (raw: string): JSONContent => {
    const written = writtenAs(raw);
    if (readBlock(raw)) return { type: 'entryBlock', attrs: { raw } };
    // A link by name means nothing without the line that names its target.
    if (targets.size && [...raw.matchAll(/\[([^[\]]+)\]/g)].some((found) => targets.has(name(found[1]!)))) return written;
    try {
      if (!keeps(raw)) return written;
      const found = parse(raw).content ?? [];
      if (found.length !== 1) return written;
      PageNode.fromJSON(schema, found[0]!).check();
      const again = toMarkdown({ type: 'doc', content: found });
      const twice = parse(again).content ?? [];
      return twice.length === 1 && keyOf(twice[0]!) === keyOf(found[0]!) && sides(again) === sides(raw) ? found[0]! : written;
    } catch { return written; }
  };

  let at = 0;
  // The reader gives some parts, such as checklists, in its own words. The part is always taken from the text itself.
  const space = () => { at += /^(?:[^\S\n]*\n)*(?:[^\S\n]+$)?/.exec(text.slice(at))![0].length; };
  const add = (raw: string, node = read(raw)) => {
    const start = at;
    const end = at += raw.length;
    // Spaces that end a line belong to the space after the part.
    at += /^[^\S\n]*(?=\n|$)/.exec(text.slice(at))?.[0].length ?? 0;
    space();
    chunks.push({ own: source.slice(origin(start), origin(end)), gap: source.slice(origin(end), origin(at)), type: node.type!, key: keyOf(node) });
    nodes.push(node);
  };
  const front = FRONT.exec(text)?.[0].trimEnd();
  if (front) add(front, writtenAs(front));
  else space();
  const lead = front ? '' : source.slice(0, origin(at));
  const tokens = lexer(text.slice(at)).map((token) => token.raw.replace(/^(?:[^\S\n]*\n)+/, '').trimEnd()).filter(Boolean);
  for (let index = 0; at < text.length; index++) {
    // Should the reader leave something out, the rest is kept as one part.
    const known = tokens[index] && text.startsWith(tokens[index]!, at);
    add(known ? tokens[index]! : text.slice(at).trimEnd());
    if (!known) index = tokens.length;
  }

  /** The parts the editor holds as they were read. It makes a new node for every change, and only then. */
  const untouched = new WeakMap<PageNode, number>();

  const write = (page: PageNode) => {
    interface Piece { text: string; from: number | null; type: string; made?: boolean }
    const taken = new Set<number>();
    const pieces: (Piece | null)[] = [];
    page.forEach((node, _, index) => {
      const from = untouched.get(node);
      if (from === undefined) return void (pieces[index] = null);
      pieces[index] = { text: chunks[from]!.own, from: taken.has(from) ? null : from, type: node.type.name };
      taken.add(from);
    });
    let last = -1;
    page.forEach((node, _, index) => {
      const known = pieces[index];
      if (known) { last = known.from ?? last; return; }
      if (isBlank(node)) return;
      // A change that was taken back gives the part its own text again: the one that stood here, when several are alike.
      const key = JSON.stringify(node.toJSON());
      const alike = chunks.flatMap((chunk, place) => chunk.key === key ? [place] : []);
      const free = alike.filter((place) => !taken.has(place));
      const from = free.includes(last + 1) ? last + 1 : free[0] ?? null;
      const own = from ?? alike[0];
      if (from !== null) { taken.add(from); last = from; }
      pieces[index] = { from, type: node.type.name, text: own !== undefined ? chunks[own]!.own : nodeText(node), made: own === undefined };
    });
    const parts = pieces.filter((piece) => piece !== null && piece !== undefined && piece.text !== '') as Piece[];
    // An edited part keeps the space around it when it still stands between the same parts.
    const standing = parts.length === chunks.length && parts.every((part, index) => part.from === null ? part.type === chunks[index]!.type : part.from === index);
    parts.forEach((part, index) => {
      if (standing) part.from = index;
      if (part.from !== null) return;
      const before = index ? parts[index - 1]!.from : -1;
      const place = before === null ? null : before + 1;
      if (place !== null && chunks[place]?.type === part.type && (index + 1 < parts.length ? parts[index + 1]!.from === place + 1 : place === chunks.length - 1)) part.from = place;
    });
    // What was typed gets the line breaks its part had, or else the ones most used in the text.
    for (const part of parts) if (part.made) {
      const before = part.from === null ? '' : chunks[part.from]!.own;
      part.text = part.text.replace(/\n/g, before.includes('\n') ? usualBreak(before) : eol);
    }
    if (!parts.length) return chunks.length ? '' : source;
    let result = parts[0]!.from === 0 ? lead : '';
    parts.forEach((part, index) => {
      const gap = part.from === null ? null : chunks[part.from]!.gap;
      const next = parts[index + 1];
      result += part.text + (!next ? part.from === chunks.length - 1 ? gap ?? '' : '' : gap !== null && next.from === part.from! + 1 ? gap : eol + eol);
    });
    return result;
  };

  const start = (page: PageNode) => {
    if (page.childCount < nodes.length) return false;
    let same = true;
    page.forEach((node, _, index) => {
      if (index >= nodes.length) same &&= isBlank(node);
      else if (JSON.stringify(node.toJSON()) !== chunks[index]!.key) same = false;
      else untouched.set(node, index);
    });
    return same && write(page) === source;
  };
  const content: JSONContent = { type: 'doc', content: nodes.length ? nodes : [{ type: 'paragraph' }] };
  return start(PageNode.fromJSON(schema, content)) ? { content, start, write } : null;
}

/** One part of the page as Markdown. */
function nodeText(node: PageNode) {
  return node.type.name === 'entryBlock' || node.type.name === 'entryWritten' ? String(node.attrs.raw) : toMarkdown({ type: 'doc', content: [node.toJSON()] }).trim();
}
