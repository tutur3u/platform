/** The parts of mammoth's own document that are read here. It has no types for them. */
interface Node { type: string; value?: string; checked?: boolean; children?: Node[]; body?: Node[] }
interface Root extends Node { notes: { resolve(reference: Node): Node | null } }
interface Xml { name?: string; children?: Xml[] }

const SHAPES = new Set(['oval', 'line', 'polyline', 'arc', 'curve'].map((shape) => `v:${shape}`));

/**
 * mammoth reads the words in a rectangle, and passes over those in an ellipse and other shapes. So they are given to it as
 * rectangles, too. Only for the process that reads documents.
 */
export async function keepShapes() {
  const { default: xml } = await import('mammoth/lib/xml/index.js') as { default: { readString: ((text: string, names: unknown) => Promise<Xml>) & { kept?: true } } };
  const read = xml.readString;
  if (read.kept) return;
  xml.readString = Object.assign(async (text: string, names: unknown) => {
    const root = await read(text, names);
    const open = [root];
    for (let node = open.pop(); node; node = open.pop()) {
      if (node.name && SHAPES.has(node.name)) node.name = 'v:rect';
      for (const child of node.children ?? []) open.push(child);
    }
    return root;
  }, { kept: true as const });
}

/** The words of a Word file: line breaks, boxes that are ticked or not, and its notes, which follow at the end. */
export async function wordText(bytes: Buffer, most: number): Promise<string> {
  const { default: mammoth } = await import('mammoth');
  await keepShapes();
  let root: Root | undefined;
  await mammoth.convertToHtml({ buffer: bytes }, {
    externalFileAccess: false,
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
