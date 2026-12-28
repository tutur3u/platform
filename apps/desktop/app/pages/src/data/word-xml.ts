/** What mammoth reads of a part of a Word file. It has no types for it. */
export interface Xml { type?: string; name?: string; attributes: Record<string, string | undefined>; children: Xml[]; first(name: string): Xml | undefined; firstOrEmpty(name: string): Xml }
interface Tools { readString: ((text: string, names: unknown) => Promise<Xml>) & { kept?: true }; element(name: string, attributes?: Record<string, string>, children?: Xml[]): Xml }

const SHAPES = new Set(['oval', 'line', 'polyline', 'arc', 'curve'].map((shape) => `v:${shape}`));
/** A place to go on at, and a new line, which mammoth passes over. Without them two words become one. */
const SPACES: Record<string, string> = { 'w:cr': 'w:br', 'w:ptab': 'w:tab' };

let look: ((part: Xml, make: Tools['element']) => void) | undefined;
let pictures = true;

/** All elements below this one, in the order they stand in the file. A file can be too deep for a function that calls itself. */
export function* within(root: Xml): Generator<Xml> {
  const open = [root];
  for (let node = open.pop(); node; node = open.pop()) {
    yield node;
    for (let at = (node.children?.length ?? 0) - 1; at >= 0; at -= 1) open.push(node.children[at]!);
  }
}

function mend(root: Xml) {
  for (const node of within(root)) {
    if (!node.name) continue;
    node.name = SPACES[node.name] ?? node.name;
    const shape = SHAPES.has(node.name);
    // mammoth reads the words in a rectangle, and passes over those in an ellipse and other shapes.
    if (shape) node.name = 'v:rect';
    // A picture that is named and not there would make the whole file unreadable.
    if (shape || !pictures) node.children = node.children.filter(({ name }) => name !== 'v:imagedata' && name !== 'a:blip');
  }
}

/**
 * Lets the parts of the next Word file be seen, and put right, before mammoth reads them. Only for the process that reads
 * documents, which reads one file and ends.
 */
export async function beforeMammoth(options: { pictures: boolean; look?: typeof look }) {
  ({ pictures, look } = options);
  const { default: xml } = await import('mammoth/lib/xml/index.js') as { default: Tools };
  const read = xml.readString;
  if (read.kept) return;
  xml.readString = Object.assign(async (text: string, names: unknown) => {
    const root = await read(text, names);
    mend(root);
    look?.(root, xml.element);
    return root;
  }, { kept: true as const });
}
