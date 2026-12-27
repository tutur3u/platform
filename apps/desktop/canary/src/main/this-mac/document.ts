/**
 * A formatted text, in the same form as in the web apps: the JSON of Tiptap.
 * The app looks at its frame only. A kind of node that it doesn't know stays
 * as it is, because a newer editor may have written it.
 */
type Node = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: unknown[];
  text?: string;
};
/** What somebody reads there, and whether it stands within a line. */
type Said = { text: string; isInline: boolean };

/** Lists in lists and tables take a few; far more is no document. */
const DEEPEST = 100;
const LONGEST_NAME = 100;
/** Of everything in it, also what a node only carries along. */
const DEEPEST_JSON = 300;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function nodeOf(value: unknown): Node {
  if (!isObject(value)) throw new Error('no node');
  const { type, attrs, content, marks, text } = value;
  if (typeof type !== 'string' || !type || type.length > LONGEST_NAME)
    throw new Error('a node without a type');
  if (
    !(attrs === undefined || attrs === null || isObject(attrs)) ||
    !(content === undefined || Array.isArray(content)) ||
    !(marks === undefined || Array.isArray(marks)) ||
    (type === 'text' ? typeof text !== 'string' : text !== undefined)
  )
    throw new Error('not built like a node');
  return value as Node;
}

function checkDepth(value: unknown, depth = 0): void {
  if (typeof value !== 'object' || value === null) return;
  if (depth > DEEPEST_JSON) throw new Error('too deep');
  for (const one of Object.values(value)) checkDepth(one, depth + 1);
}

function read(value: unknown, depth = 0): Said {
  if (depth > DEEPEST) throw new Error('too deep');
  const { type, attrs, content, text } = nodeOf(value);
  if (type === 'text') return { text: text ?? '', isInline: true };
  if (type === 'hardBreak') return { text: '\n', isInline: true };
  if (!content) {
    // A person or a page that is mentioned, for example.
    const name = attrs?.label ?? attrs?.displayName;
    return typeof name === 'string'
      ? { text: name, isInline: true }
      : { text: '', isInline: false };
  }
  let all = '';
  let before: Said | null = null;
  for (const one of content) {
    const said = read(one, depth + 1);
    if (before && !(before.isInline && said.isInline)) all += '\n';
    all += said.text;
    before = said;
  }
  return { text: all, isInline: false };
}

/**
 * The document as it is kept, and its plain text for lists and the search.
 * `clean` repairs each text in it. Throws if it is no document.
 */
export function readDocument(
  given: unknown,
  longest: number,
  clean: (text: string) => string
): { content: string; text: string } {
  const json = typeof given === 'string' ? given : JSON.stringify(given);
  if (typeof json !== 'string' || json.length > longest)
    throw new Error('too long');
  const root: unknown = JSON.parse(json, (_name, value) =>
    typeof value === 'string' ? clean(value) : value
  );
  if (nodeOf(root).type !== 'doc') throw new Error('no document');
  checkDepth(root);
  const { text } = read(root);
  const content = JSON.stringify(root);
  // Written again it can be longer: 1e20 becomes a one with twenty zeros.
  if (content.length > longest) throw new Error('too long');
  return { content, text };
}
