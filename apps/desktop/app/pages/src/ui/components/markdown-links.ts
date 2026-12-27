interface Node {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
}

export const RECORD_HREF = '#lumen-record-';
const LINK = /\[\[([^[\]\n|]{1,200})(?:\|([^[\]\n]{1,200}))?\]\]/g;

/** Shows [[Title]] as its words. Whoever draws the text finds the record behind them. */
export function markdownLinks() {
  function split(text: string): Node[] {
    const found: Node[] = [];
    let done = 0;
    for (const match of text.matchAll(LINK)) {
      if (match.index > done) found.push({ type: 'text', value: text.slice(done, match.index) });
      found.push({ type: 'link', url: RECORD_HREF + encodeURIComponent(match[1]!.trim().toWellFormed()), children: [{ type: 'text', value: match[2] || match[1]! }] });
      done = match.index + match[0].length;
    }
    if (found.length && done < text.length) found.push({ type: 'text', value: text.slice(done) });
    return found;
  }
  function visit(node: Node) {
    // A link inside a link is only its own words.
    if (!node.children || node.type === 'link' || node.type === 'linkReference') return;
    node.children = node.children.flatMap((child) => {
      const parts = child.type === 'text' && child.value?.includes('[[') ? split(child.value) : [];
      if (!parts.length) { visit(child); return [child]; }
      return parts;
    });
  }
  return visit;
}
