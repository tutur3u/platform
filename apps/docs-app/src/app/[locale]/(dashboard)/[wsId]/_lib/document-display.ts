/**
 * Titles, previews and sources for docs in the list. Pure, so the list page,
 * grid and tests share one reading of a document's stored fields.
 */

/**
 * Names Meet stores for a meeting created without one, in every locale it has
 * shipped. Mirrors `STORED_DEFAULT_MEETING_NAMES` in meet-core's
 * `meeting-display-name.ts`. A doc with one of these names came from a
 * meeting; a source column on the document can replace this check.
 */
const STORED_DEFAULT_MEETING_NAMES = [
  'Untitled meeting',
  'Cuộc họp chưa đặt tên',
] as const;

export type DocumentSource = 'meeting' | 'doc';

export function documentSource(
  name: string | null | undefined
): DocumentSource {
  const stored = name?.trim().normalize('NFC');
  if (!stored) return 'doc';
  return STORED_DEFAULT_MEETING_NAMES.some(
    (known) => known.normalize('NFC') === stored
  )
    ? 'meeting'
    : 'doc';
}

type Node = {
  type?: string;
  text?: string;
  content?: Node[];
  attrs?: Record<string, unknown>;
};

function asNode(value: unknown): Node | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Node)
    : null;
}

function children(node: Node | null): Node[] {
  const content = node?.content;
  if (!Array.isArray(content)) return [];
  return content.filter((child): child is Node => asNode(child) !== null);
}

function textOf(node: Node): string {
  if (typeof node.text === 'string') return node.text;
  return children(node).map(textOf).join('');
}

function blocks(content: unknown): Node[] {
  return children(asNode(content));
}

/** The text of the first non-empty heading, or null. */
export function firstHeading(content: unknown): string | null {
  for (const block of blocks(content)) {
    if (block.type !== 'heading') continue;
    const text = textOf(block).replace(/\s+/g, ' ').trim();
    if (text) return text;
  }
  return null;
}

/**
 * The opening body text, skipping the heading used as a title, collapsed to
 * one line and cut at a word boundary near `max` characters.
 */
export function documentPreview(content: unknown, max = 160): string {
  const parts: string[] = [];
  let length = 0;
  let skippedTitle = false;
  for (const block of blocks(content)) {
    const text = textOf(block).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (block.type === 'heading' && !skippedTitle) {
      skippedTitle = true;
      continue;
    }
    parts.push(text);
    length += text.length + 1;
    if (length > max) break;
  }
  const joined = parts.join(' ');
  if (joined.length <= max) return joined;
  const cut = joined.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export type DocumentTitle =
  | { kind: 'named'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'meeting'; at: string }
  | { kind: 'untitled' };

/**
 * What to call a doc. A meeting doc with a stored default name takes its
 * first heading, else its meeting time, so a list of them stays scannable.
 */
export function documentTitle(doc: {
  name: string | null;
  content: unknown;
  created_at: string;
}): DocumentTitle {
  const name = doc.name?.trim();
  if (name && documentSource(name) === 'doc')
    return { kind: 'named', text: name };
  const heading = firstHeading(doc.content);
  if (heading) return { kind: 'heading', text: heading };
  if (name) return { kind: 'meeting', at: doc.created_at };
  return { kind: 'untitled' };
}
