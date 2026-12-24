import { OFFICE_LIMITS as LIMITS, type WordBlock, type WordFile, type WordLook, type WordPart, type WordText } from '../chat-files/office-types';
import { pictureMime, pictureSize } from '../chat-files/types';
import { checkOfficeZip } from './document-parse';
import { smallPicture } from './small-picture';
import { keepLists, type WordItem, wordItems } from './word-lists';
import { beforeMammoth } from './word-xml';

/** The parts of mammoth's own document that are read here. It has no types for them. */
interface Node {
  type: string;
  children?: Node[];
  value?: string;
  styleName?: string | null;
  numbering?: { item: WordItem } | null;
  alignment?: string | null;
  isBold?: boolean; isItalic?: boolean; isUnderline?: boolean; isStrikethrough?: boolean; isAllCaps?: boolean;
  verticalAlignment?: string;
  isHeader?: boolean; colSpan?: number; rowSpan?: number;
  checked?: boolean;
  breakType?: string;
  altText?: string | null;
  readAsBuffer?: () => Promise<Buffer>;
  noteType?: string; noteId?: string;
  body?: Node[];
}
interface Root extends Node { notes: { resolve: (reference: Node) => Node | null } }

const span = (value: number | undefined) => value && Number.isInteger(value) && value > 1 ? Math.min(value, LIMITS.columns) : undefined;

/**
 * A Word file as headings, paragraphs, lists and tables. Nothing of the file is turned into HTML, and nothing is fetched:
 * a picture that lies somewhere else is only named as missing. Runs in the process that reads documents.
 */
export async function readWord(bytes: Buffer): Promise<WordFile> {
  checkOfficeZip(bytes);
  const { default: mammoth } = await import('mammoth');
  const items = wordItems();
  await beforeMammoth({ pictures: true, look: items.see });
  await keepLists(items);
  let root: Root | undefined;
  await mammoth.convertToHtml({ buffer: bytes }, {
    externalFileAccess: false,
    // A file can bring rules of its own for that HTML, and a small one can keep them busy without end.
    includeEmbeddedStyleMap: false,
    // Its own document is all that is needed, so what it would turn into HTML is empty.
    transformDocument: (document: Root) => { root = document; return { ...document, children: [] }; },
  } as never);

  let [letters, blocks, pieces, pictureBytes, cut, unsure] = [0, 0, 0, 0, false, false];
  const pictures: WordFile['pictures'] = [];
  const known = new Map<string, number>();
  const notes: WordBlock[][] = [];
  const noted: Node[] = [];
  const full = () => { if (letters < LIMITS.letters && blocks < LIMITS.blocks && pieces < LIMITS.pieces) return false; cut = true; return true; };

  const picture = async (node: Node): Promise<WordPart> => {
    let found: Buffer;
    // One in the file can be read. For everything else mammoth has only an address, and refuses to open it.
    try { found = await node.readAsBuffer!(); } catch (error) { return { missing: /external/i.test(String(error)) ? 'outside' : 'kind' }; }
    if (!pictureMime(found)) return { missing: 'kind' };
    const key = Bun.hash(found).toString();
    const alt = node.altText?.trim().slice(0, 300);
    const show = (index: number) => ({ picture: index, ...(alt ? { alt } : {}) });
    if (known.has(key)) return show(known.get(key)!);
    if (pictures.length >= LIMITS.pictures || pictureBytes >= LIMITS.pictureBytes) { cut = true; return { missing: 'kind' }; }
    try {
      const { mime, data } = await smallPicture(found, LIMITS.side);
      pictureBytes += data.length;
      // With its size, so that the words below it do not move when it is drawn.
      known.set(key, pictures.push({ src: `data:${mime};base64,${data}`, ...pictureSize(Buffer.from(data, 'base64'))! }) - 1);
      return show(pictures.length - 1);
    } catch { return { missing: 'kind' }; }
  };

  const inline = async (nodes: readonly Node[] | undefined, looks: WordLook[], parts: WordPart[], extra: Node[]) => {
    const say = (text: string) => {
      if (!text || full()) return;
      const room = text.slice(0, LIMITS.letters - letters);
      letters += room.length;
      if (room.length < text.length) cut = true;
      const last = parts.at(-1);
      pieces += 1;
      if (!looks.length) { if (typeof last === 'string') parts[parts.length - 1] = last + room; else parts.push(room); return; }
      if (last && typeof last === 'object' && 't' in last && last.as.join() === looks.join()) last.t += room;
      else parts.push({ t: room, as: looks });
    };
    for (const node of nodes ?? []) {
      if (full()) return;
      if (node.type === 'run') {
        const own: WordLook[] = [...node.isBold ? ['b' as const] : [], ...node.isItalic ? ['i' as const] : [], ...node.isUnderline ? ['u' as const] : [], ...node.isStrikethrough ? ['s' as const] : [],
          ...node.verticalAlignment === 'superscript' ? ['sup' as const] : node.verticalAlignment === 'subscript' ? ['sub' as const] : []];
        await inline(node.children, [...new Set([...looks, ...own])], parts, extra);
      } else if (node.type === 'hyperlink') await inline(node.children, [...new Set([...looks, 'a' as const])], parts, extra);
      else if (node.type === 'text') say(node.value ?? '');
      else if (node.type === 'tab') say('\t');
      else if (node.type === 'break') say('\n');
      else if (node.type === 'checkbox') { pieces += 1; parts.push({ checked: node.checked === true }); }
      else if (node.type === 'image') { pieces += 1; parts.push(await picture(node)); }
      else if (node.type === 'noteReference') {
        const note = root!.notes.resolve(node);
        if (note) { pieces += 1; let at = noted.indexOf(note); if (at < 0) at = noted.push(note) - 1; parts.push({ note: at + 1 }); }
      } else if (node.type === 'paragraph' || node.type === 'table') extra.push(node);
      else if (node.children) await inline(node.children, looks, parts, extra);
    }
  };

  const block = async (nodes: readonly Node[] | undefined, depth = 0): Promise<WordBlock[]> => {
    const found: WordBlock[] = [];
    for (const node of nodes ?? []) {
      if (full()) break;
      if (node.type === 'table') {
        if (depth >= LIMITS.depth) { cut = true; continue; }
        const rows = [];
        // How wide a row is already, by cells that reach down into it.
        const taken: number[] = [];
        for (const row of node.children ?? []) {
          if (row.type !== 'tableRow' || full()) continue;
          blocks += 1;
          const cells = [];
          const at = rows.length;
          let wide = taken[at] ?? 0;
          for (const cell of row.children ?? []) {
            if (full()) break;
            const [across, down] = [span(cell.colSpan), span(cell.rowSpan)];
            wide += across ?? 1;
            if (wide > LIMITS.columns) { cut = true; break; }
            for (let below = at + 1; below < at + (down ?? 1); below += 1) taken[below] = (taken[below] ?? 0) + (across ?? 1);
            // A browser makes room for everything a cell covers.
            pieces += (across ?? 1) * (down ?? 1);
            cells.push({ ...(across ? { across } : {}), ...(down ? { down } : {}), blocks: await block(cell.children, depth + 1) });
          }
          rows.push({ ...(row.isHeader ? { head: true as const } : {}), cells });
        }
        if (rows.length) found.push({ kind: 'table', rows });
        continue;
      }
      if (node.type !== 'paragraph') { found.push(...await block(node.children, depth)); continue; }
      blocks += 1;
      const parts: WordPart[] = [];
      const extra: Node[] = [];
      await inline(node.children, [], parts, extra);
      const level = /^(?:heading (\d)|(title))$/i.exec(node.styleName ?? '');
      const text: WordText = { kind: 'text', parts };
      if (level) text.level = Math.min(6, Math.max(1, Number(level[1] ?? 1)));
      if (node.numbering) {
        const { depth, mark } = node.numbering.item;
        unsure ||= mark === null;
        text.item = { depth, ...(mark === undefined ? {} : { mark: mark ?? '' }) };
      }
      if (node.alignment === 'center') text.align = 'center';
      if (node.alignment === 'right' || node.alignment === 'end') text.align = 'end';
      // Word gives an empty item its number, too.
      if (parts.length || text.item) found.push(text);
      // Text boxes hang on a paragraph and have paragraphs of their own.
      found.push(...await block(extra, depth + 1));
    }
    return found;
  };

  const body = await block(root?.children);
  // A note can point to another one, which then joins the list.
  for (let at = 0; at < noted.length && !full(); at += 1) notes.push(await block(noted[at]!.body));
  return { kind: 'word', blocks: body, notes, pictures, cut, ...(unsure ? { unsure: true as const } : {}) };
}
