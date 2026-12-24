interface Node {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

/** An address as people know one, or a place that Lumen itself put there. */
const WRITTEN = /^(?:https?:\/\/[^\\/\s]|#)/i;

/** One that only a browser would complete, such as "https:/site" or "//site". It drops what stands before it, and tabs and new lines inside. */
export const halfAddress = (address: string) => /^(?:https?:(?!\/\/[^\\/])|[\\/]{2})/i.test(address.replace(/^[\0- ]+|[\t\n\r]/g, ''));

/**
 * A browser also takes "https:/site" for an address. The step after this one writes every address in full, and then nobody
 * could tell any more. So such a link becomes its words here, also in a text that was saved long ago.
 */
export function markdownAddresses() {
  function visit(node: Node) {
    const href = node.properties?.href;
    if (node.type === 'element' && href !== undefined && !(typeof href === 'string' && WRITTEN.test(href))) Object.assign(node, { tagName: node.tagName === 'a' ? 'span' : node.tagName, properties: {} });
    node.children?.forEach(visit);
  }
  return visit;
}
