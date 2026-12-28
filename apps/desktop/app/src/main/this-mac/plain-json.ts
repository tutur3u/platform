/** What the contents of Sheets, Slides and Whiteboards have in common. */
export type Json = Record<string, unknown>;
export type Kept = { content: string; text: string };

/** Far more than any of the three nests. */
const DEEPEST = 100;
/** Enough of the words for lists and the search. */
const LONGEST_TEXT = 1_000_000;

export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function repaired(
  value: unknown,
  clean: (text: string) => string,
  depth = 0
): unknown {
  if (typeof value === 'string') return clean(value);
  if (typeof value !== 'object' || value === null) return value;
  if (depth > DEEPEST) throw new Error('too deep');
  if (Array.isArray(value))
    return value.map((one) => repaired(one, clean, depth + 1));
  // A map, so that a field called "__proto__" stays an ordinary field.
  const fields = new Map<string, unknown>();
  for (const [name, one] of Object.entries(value)) {
    const plain = clean(name);
    // Two names that become one would lose what stands behind the first.
    if (fields.has(plain)) throw new Error('a name twice');
    fields.set(plain, repaired(one, clean, depth + 1));
  }
  return Object.fromEntries(fields);
}

/** The content as an object, with every text in it repaired. */
export function readObject(
  given: unknown,
  longest: number,
  clean: (text: string) => string
): Json {
  const json = typeof given === 'string' ? given : JSON.stringify(given);
  if (typeof json !== 'string' || json.length > longest)
    throw new Error('too long');
  const root = repaired(JSON.parse(json), clean);
  if (!isObject(root)) throw new Error('no content');
  return root;
}

/** The form of the content. A higher one is a newer app's, not ours to keep. */
export function hasForm(root: Json, known: number): void {
  if (root.format !== known) throw new Error('another format');
}

export function keep(root: Json, longest: number, words: Iterable<string>) {
  const content = JSON.stringify(root);
  // A repaired text can take more room in JSON than before.
  if (content.length > longest) throw new Error('too long');
  const lines: string[] = [];
  let room = LONGEST_TEXT;
  for (const word of words) {
    const line = word.trim();
    if (!line) continue;
    if (line.length >= room) {
      lines.push(line.slice(0, room).toWellFormed());
      break;
    }
    lines.push(line);
    room -= line.length + 1;
  }
  return { content, text: lines.join('\n') } satisfies Kept;
}
