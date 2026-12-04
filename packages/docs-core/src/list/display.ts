/**
 * Titles, previews and sources for docs in the list. Pure, so the list page,
 * grid and tests share one reading of a document's stored fields.
 */

/**
 * Names Meet stores for a meeting created without one, in every locale it has
 * shipped. Mirrors `STORED_DEFAULT_MEETING_NAMES` in meet-core's
 * `meeting-display-name.ts`. Only a meeting doc's name is read against this
 * list, to tell a stored default from a name someone chose.
 */
const STORED_DEFAULT_MEETING_NAMES = [
  'Untitled meeting',
  'Cuộc họp chưa đặt tên',
] as const;

export type DocumentSource = 'meeting' | 'doc';

/** Web marks a doc that backs a Meet meeting; anything else is a doc. */
export function documentSource(doc: {
  source?: 'meeting' | null;
}): DocumentSource {
  return doc.source === 'meeting' ? 'meeting' : 'doc';
}

function isStoredDefaultMeetingName(name: string) {
  const stored = name.normalize('NFC');
  return STORED_DEFAULT_MEETING_NAMES.some(
    (known) => known.normalize('NFC') === stored
  );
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
 * What to call a doc. A doc without a chosen name takes its first heading;
 * a meeting doc then falls back to its meeting time, so a list of them stays
 * scannable. The list and the editor both read this.
 */
export function documentTitle(doc: {
  name?: string | null;
  content?: unknown;
  created_at?: string;
  source?: 'meeting' | null;
}): DocumentTitle {
  const name = doc.name?.trim();
  const meeting = documentSource(doc) === 'meeting';
  if (name && !(meeting && isStoredDefaultMeetingName(name)))
    return { kind: 'named', text: name };
  const heading = firstHeading(doc.content);
  if (heading) return { kind: 'heading', text: heading };
  if (meeting && doc.created_at) return { kind: 'meeting', at: doc.created_at };
  return { kind: 'untitled' };
}
