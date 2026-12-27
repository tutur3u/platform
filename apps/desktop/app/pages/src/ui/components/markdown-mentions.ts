interface Node { type: string; value?: string; url?: string; children?: Node[] }

/** New each time the app opens and never shown, so no text can hold an address that counts as a tag. */
const HREF = `#lumen-tag-${[...crypto.getRandomValues(new Uint32Array(4))].join('-')}-`;
/** Which of the words an address stands for, when it was made here. */
export function mentioned(url: string | undefined) {
  const rest = url?.startsWith(HREF) ? url.slice(HREF.length) : '';
  return /^\d{1,2}$/.test(rest) ? Number(rest) : undefined;
}

/** Turns the words of tags, each with its @, into links. Only words that were stored as a tag of this message are given here. */
export function markdownMentions({ words }: { words: readonly string[] }) {
  const longest = [...new Set(words)].filter(Boolean).sort((a, b) => b.length - a.length).map((each) => each.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!longest.length) return () => {};
  const found = new RegExp(`(?<![\\p{L}\\p{N}])(${longest.join('|')})(?![\\p{L}\\p{N}\\p{M}_])`, 'gu');
  const visit = (node: Node) => {
    if (!node.children || ['link', 'linkReference'].includes(node.type)) return;
    node.children = node.children.flatMap((child): Node[] => {
      if (child.type !== 'text' || !child.value) { visit(child); return [child]; }
      return child.value.split(found).flatMap((value, at): Node[] => !value ? [] : at % 2 ? [{ type: 'link', url: HREF + words.indexOf(value), children: [{ type: 'text', value }] }] : [{ type: 'text', value }]);
    });
  };
  return visit;
}
