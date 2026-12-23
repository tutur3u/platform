import { markWords, wordsOf } from '../lib/text-changes';
import { DAY_HREF } from './markdown-dates';

interface Node {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  start?: number | null;
  checked?: boolean | null;
  children?: Node[];
  data?: Record<string, unknown>;
}

export interface Changes {
  /** The text this one is compared with. */
  other: string;
  side: 'before' | 'after';
  /** Shows the parts that did not change too. */
  whole?: boolean;
}

/** The letters shown before the rest waits for "Show all text". */
const MOST = 560;
/** Words kept on each side of a change in a long part. */
const AROUND = 10;
const PARTS = new Set(['paragraph', 'heading', 'tableRow', 'code', 'math']);
/** Shown as one thing, so marked as one. */
const WHOLE = new Set(['inlineCode', 'inlineMath', 'image', 'imageReference', 'code', 'math']);

interface Part { node: Node; words: string[]; at: Map<Node, number> }

/** Paragraphs, headings, table rows and code, each with its words in order. */
function read(root: Node) {
  const parts: Part[] = [];
  function words(node: Node, part: Part, link = '') {
    if (WHOLE.has(node.type)) { part.at.set(node, part.words.length); part.words.push(`${node.value ?? node.alt ?? ''}${link}`); return; }
    if (node.type === 'text') { part.at.set(node, part.words.length); for (const word of wordsOf(node.value ?? '')) part.words.push(word + link); return; }
    const inside = node.type === 'link' && node.url && !node.url.startsWith(DAY_HREF) ? `\n${node.url}` : link;
    node.children?.forEach((child) => words(child, part, inside));
  }
  function visit(node: Node, box = '') {
    if (PARTS.has(node.type)) {
      const part: Part = { node, words: [], at: new Map() };
      if (box) part.words.push(box);
      words(node, part);
      parts.push(part);
      return;
    }
    const own = node.type === 'listItem' && typeof node.checked === 'boolean' ? `\n${node.checked}` : '';
    node.children?.forEach((child, at) => visit(child, at ? '' : own));
  }
  visit(root);
  return parts;
}

/** Marks what differs from another text on the rendered text, and leaves out what stayed the same. */
export function markdownChanges(this: { parse: (text: string) => unknown }, { other, side, whole }: Changes) {
  return (root: Node) => {
    const own = read(root);
    const others = read(this.parse(other) as Node);
    const texts = [own, others].map((parts) => parts.map((part) => part.words)) as [string[][], string[][]];
    const marks = side === 'before' ? markWords(texts[0], texts[1])[0] : markWords(texts[1], texts[0])[1];
    // When everything is new, the heading over it says so and marks would only be in the way.
    const all = marks.words.every((words) => words.every(Boolean));
    const changed = new Map(own.map((part, at) => [part.node, { part, changed: marks.parts[at]!, marks: marks.words[at]!, shown: null as boolean[] | null }]));
    if (!whole) {
      const some = marks.parts.includes(true);
      let room = MOST;
      const long = own.reduce((sum, part, at) => sum + (marks.parts[at] || !some ? part.words.join(' ').length : 0), 0) > MOST;
      for (const item of changed.values()) {
        if (some && !item.changed) continue;
        item.changed = room > 0;
        if (!item.changed || !long) continue;
        const { words } = item.part;
        const plain = all || !item.marks.includes(true);
        item.shown = words.map((word, at) => {
          const near = plain || item.marks.slice(Math.max(0, at - AROUND), at + AROUND + 1).includes(true);
          if (!near || room <= 0) return false;
          room -= word.length + 1;
          return true;
        });
      }
      prune(root);
    }
    rewrite(root);

    function prune(node: Node) {
      if (!node.children) return;
      const ordered = node.type === 'list' && typeof node.start === 'number' ? node.start : null;
      const table = node.type === 'table';
      node.children = node.children.filter((child, at) => {
        if (ordered !== null) child.data = { ...child.data, hProperties: { value: ordered + at } };
        const found = changed.get(child);
        if (found) return found.changed || (table && at === 0);
        if (child.type === 'definition') return true;
        if (!child.children) return false;
        prune(child);
        return child.children.length > 0;
      });
      if (table && node.children.length === 1 && !changed.get(node.children[0]!)?.changed) node.children = [];
    }

    function rewrite(node: Node, part?: ReturnType<typeof changed.get>) {
      const inside = changed.get(node) ?? part;
      // Struck-out text of the entry itself must not look like a removal.
      if (node.type === 'delete') node.data = { ...node.data, hName: 's' };
      if (!node.children) return;
      node.children = node.children.flatMap((child) => {
        if (!inside) { rewrite(child); return [child]; }
        const from = inside.part.at.get(child);
        if (from !== undefined && WHOLE.has(child.type)) {
          if (inside.shown && !inside.shown[from]) return [];
          return inside.marks[from] && !all ? [mark([child])] : [child];
        }
        if (from !== undefined) return split(child, from, inside);
        rewrite(child, inside);
        const only = child.children?.length === 1 ? child.children[0] : undefined;
        // A link that is new as a whole is marked around it, as a date in it is drawn anew.
        if (child.type === 'link' && only?.data?.changed) { child.children = only.children; return [mark([child])]; }
        return child.children?.length === 0 && !child.type.startsWith('table') ? [] : [child];
      });
    }

    function split(node: Node, from: number, { marks: own, shown }: NonNullable<ReturnType<typeof changed.get>>): Node[] {
      const text = node.value ?? '';
      const found: { value: string; marked: boolean }[] = [];
      const add = (value: string, marked: boolean) => {
        const last = found.at(-1);
        if (last && last.marked === marked) last.value += value; else if (value) found.push({ value, marked });
      };
      let [done, hidden] = [0, false];
      wordsOf(text).forEach((word, index) => {
        const at = text.indexOf(word, done);
        const gap = text.slice(done, at);
        done = at + word.length;
        if (shown && !shown[from + index]) { if (!hidden) add(' … ', false); hidden = true; return; }
        hidden = false;
        const marked = !all && own[from + index]!;
        // The space between two changed words belongs to them.
        add(gap, Boolean(marked && found.at(-1)?.marked));
        add(word, marked);
      });
      if (!hidden) add(text.slice(done), false);
      return found.map(({ value, marked }) => marked ? mark([{ type: 'text', value }]) : { type: 'text', value });
    }
  };

  function mark(children: Node[]): Node {
    return { type: 'emphasis', children, data: { hName: side === 'before' ? 'del' : 'ins', changed: true } };
  }
}
