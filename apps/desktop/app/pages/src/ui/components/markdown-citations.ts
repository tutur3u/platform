interface Node {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
}

export const CITATION_HREF = '#lumen-source-';

/** One or several sources in one pair of brackets, such as [2], [W3] or [1, W2]. A year, such as [2024], is none. */
export const MARKS =
  /\[((?:\d{1,3}|W\d{1,4})(?:\s*[,;]\s*(?:\d{1,3}|W\d{1,4}))*)\]/g;
export const marksIn = (inside: string) =>
  inside.split(/[,;]/).map((mark) => mark.trim());

/**
 * `numbers`: the number that is shown for each mark, for a text whose sources are counted anew. A mark that isn't in
 * there stays as it was written.
 */
export function markdownCitations({
  numbers,
}: { numbers?: ReadonlyMap<string, number> } = {}) {
  const counted = (text: string, known: ReadonlyMap<string, number>) => {
    const found: Node[] = [];
    let done = 0;
    for (const match of text.matchAll(MARKS)) {
      const shown = marksIn(match[1]!).map((mark) => known.get(mark));
      if (shown.includes(undefined)) continue;
      // A mark never begins a line alone: it stays with the word before it.
      if (match.index > done)
        found.push({
          type: 'text',
          value: text.slice(done, match.index).replace(/ $/, '\u00a0'),
        });
      for (const number of new Set(shown))
        found.push({
          type: 'link',
          url: `${CITATION_HREF}${number}`,
          children: [{ type: 'text', value: `${number}` }],
        });
      done = match.index + match[0].length;
    }
    if (done < text.length)
      found.push({ type: 'text', value: text.slice(done) });
    return found;
  };
  const split = (text: string) => {
    if (numbers) return counted(text, numbers);
    const segments = text.split(/(\[\d{1,3}\])/g);
    return segments.flatMap((value, i): Node[] => {
      if (!value) return [];
      const text: Node = { type: 'text', value };
      return i % 2
        ? [
            {
              type: 'link',
              url: CITATION_HREF + value.slice(1, -1),
              children: [text],
            },
          ]
        : [text];
    });
  };
  function visit(node: Node) {
    if (
      !node.children ||
      ['link', 'linkReference', 'image', 'imageReference'].includes(node.type)
    )
      return;
    node.children = node.children.flatMap((child) => {
      if (child.type === 'text' && child.value) return split(child.value);
      visit(child);
      return child;
    });
  }
  return visit;
}
