import { beforeMammoth } from './word-xml';

/** The parts of mammoth's own document that are read here. It has no types for them. */
interface Node { type: string; value?: string; checked?: boolean; children?: Node[]; body?: Node[] }
interface Root extends Node { notes: { resolve(reference: Node): Node | null } }

/** The words of a Word file: line breaks, boxes that are ticked or not, and its notes, which follow at the end. */
export async function wordText(bytes: Buffer, most: number): Promise<string> {
  const { default: mammoth } = await import('mammoth');
  await beforeMammoth({ pictures: false });
  let root: Root | undefined;
  await mammoth.convertToHtml({ buffer: bytes }, {
    externalFileAccess: false,
    // A file can bring rules of its own for that HTML, and a small one can keep them busy without end.
    includeEmbeddedStyleMap: false,
    // Its own document is all that is needed, so what it would turn into HTML is empty.
    transformDocument: (document: Root) => { root = document; return { ...document, children: [] }; },
  } as never);
  // Each note with its number. One that is added while they are read out gets its turn, too.
  const notes = new Map<Node, number>();
  const parts: string[] = [];
  let length = 0;
  const say = (text: string) => { parts.push(text); length += text.length; };
  const read = (nodes: readonly Node[] | undefined) => {
    for (const node of nodes ?? []) {
      if (length >= most) return;
      if (node.type === 'text') say(node.value ?? '');
      else if (node.type === 'tab') say('\t');
      else if (node.type === 'break') say('\n');
      else if (node.type === 'checkbox') say(node.checked ? '[x]' : '[ ]');
      else if (node.type === 'noteReference') {
        const note = root!.notes.resolve(node);
        if (!note) continue;
        if (!notes.has(note)) notes.set(note, notes.size + 1);
        say(` [note ${notes.get(note)}]`);
      } else {
        read(node.children);
        if (node.type === 'paragraph') say('\n\n');
      }
    }
  };
  read(root?.children);
  for (const [note, number] of notes) {
    if (length >= most) break;
    say(`[note ${number}] `);
    read(note.body);
  }
  return parts.join('').slice(0, most);
}
