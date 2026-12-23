interface Node { type: string; value?: string; children?: Node[] }

/** Shows a line break that someone typed inside a paragraph, which Markdown alone reads as a space. Code and formulas have their own lines. */
export function markdownBreaks() {
  function split(node: Node): Node[] {
    if (node.type === 'text' && node.value && /[\r\n]/.test(node.value)) {
      return node.value.split(/[^\S\r\n]*(?:\r\n|\r|\n)[^\S\r\n]*/).flatMap((value, at) => [...(at ? [{ type: 'break' }] : []), ...(value ? [{ type: 'text', value }] : [])]);
    }
    if (node.children) node.children = node.children.flatMap(split);
    return [node];
  }
  return function visit(node: Node) {
    if (node.type === 'paragraph') split(node);
    else node.children?.forEach(visit);
  };
}
