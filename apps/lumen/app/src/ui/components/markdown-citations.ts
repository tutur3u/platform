interface Node {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
}

export const CITATION_HREF = '#lumen-source-';

export function markdownCitations() {
  const split = (text: string) => {
    const segments = text.split(/(\[\d{1,3}\])/g);
    return segments.flatMap((value, i): Node[] => {
      if (!value) return [];
      const text: Node = { type: 'text', value };
      return i % 2 ? [{ type: 'link', url: CITATION_HREF + value.slice(1, -1), children: [text] }] : [text];
    });
  };
  function visit(node: Node) {
    if (!node.children || ['link', 'linkReference', 'image', 'imageReference'].includes(node.type)) return;
    node.children = node.children.flatMap((child) => {
      if (child.type === 'text' && child.value) return split(child.value);
      visit(child);
      return child;
    });
  }
  return visit;
}
