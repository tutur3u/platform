import { CITATION_HREF } from './markdown-citations';

interface Node {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
}

/** New each time the app opens and never shown, so no answer can hold an address that opens a record. */
const NAME_HREF = `#lumen-name-${[...crypto.getRandomValues(new Uint32Array(4))].join('-')}-`;
const SHORTEST = 3;

/** The number of the source a name leads to, for an address made here. Nothing for any other. */
export function namedSource(url: string | undefined) {
  const rest = url?.startsWith(NAME_HREF) ? url.slice(NAME_HREF.length) : '';
  return /^\d{1,3}$/.test(rest) ? Number(rest) : undefined;
}

/**
 * Turns the names of cited records into links, wherever they stand on their own: in the text, or alone in code marks,
 * which some models put around a name. `names[0]` is the title of source 1. A name that several of them share is a link
 * only where the number of one of them stands right behind it. Runs after the numbers have become links.
 */
export function markdownNames({ names }: { names: readonly string[] }) {
  const index = new Map<string, number[]>();
  names.forEach((name, at) => {
    const title = name.normalize('NFC').trim();
    if (title.length >= SHORTEST && /\p{L}/u.test(title)) index.set(title, [...index.get(title) ?? [], at + 1]);
  });
  if (!index.size) return () => {};
  // The longest name wins where one is part of another.
  const words = [...index.keys()].sort((a, b) => b.length - a.length).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const found = new RegExp(`(?<![\\p{L}\\p{N}])(${words.join('|')})(?![\\p{L}\\p{N}])`, 'gu');
  const link = (name: string, source: number): Node => ({ type: 'link', url: NAME_HREF + source, children: [{ type: 'text', value: name }] });

  return (root: Node) => {
    /** A shared name just read, and the numbers of its records behind it so far. */
    let open: { node: Node; name: string; sources: number[]; near: Set<number> } | undefined;
    const settle = () => {
      if (open?.near.size === 1) {
        const { node, name, near } = open;
        delete node.value;
        Object.assign(node, link(name, [...near][0]!));
      }
      open = undefined;
    };
    const named = (name: string, as: Node): Node => {
      settle();
      const sources = index.get(name)!;
      if (sources.length === 1) return link(name, sources[0]!);
      open = { node: as, name, sources, near: new Set() };
      return as;
    };
    const visit = (node: Node) => {
      if (['link', 'linkReference', 'image', 'imageReference'].includes(node.type)) {
        const number = node.url?.startsWith(CITATION_HREF) ? Number(node.url.slice(CITATION_HREF.length)) : undefined;
        if (number === undefined) settle();
        else if (open?.sources.includes(number)) open.near.add(number);
        return;
      }
      if (!node.children) {
        // Only spaces and marks may stand between a name and its number.
        if (node.type !== 'html' && /[\p{L}\p{N}]/u.test(node.value ?? '')) settle();
        return;
      }
      const inline = ['strong', 'emphasis', 'delete'].includes(node.type);
      if (!inline) settle();
      node.children = node.children.flatMap((child): Node[] => {
        const value = child.value?.normalize('NFC');
        if (child.type === 'inlineCode' && value && index.has(value.trim())) return [named(value.trim(), child)];
        if (child.type !== 'text' || !value) { visit(child); return [child]; }
        return value.split(found).flatMap((part, at): Node[] => {
          if (!part) return [];
          const text = { type: 'text', value: part };
          if (at % 2) return [named(part, text)];
          visit(text);
          return [text];
        });
      });
      if (!inline) settle();
    };
    visit(root);
  };
}
