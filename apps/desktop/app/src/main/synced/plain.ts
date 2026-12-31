/** What a node of these may carry and still be nothing but words. */
const isBare = (node: Record<string, unknown>) =>
  Object.entries(node).every(
    ([name, value]) =>
      ['type', 'text', 'content'].includes(name) ||
      (name === 'marks' && Array.isArray(value) && value.length === 0) ||
      (name === 'attrs' &&
        Object.values((value ?? {}) as object).every((one) => one === null))
  );
const isNode = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The words of a description. The website keeps the JSON of its editor there,
 * and older or simple ones as they were typed. `isPlain`: they are all there is
 * to it, so the words can be changed without losing anything else.
 */
export function plainText(stored: string | null): {
  text: string;
  isPlain: boolean;
} {
  const raw = stored?.trim() ?? '';
  if (!raw.startsWith('{')) return { text: raw, isPlain: true };
  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch {
    return { text: raw, isPlain: true };
  }
  if (!isNode(root) || root.type !== 'doc') return { text: raw, isPlain: true };
  let isPlain = isBare(root);
  const read = (node: unknown, depth: number): string => {
    if (!isNode(node) || depth > 100) {
      isPlain = false;
      return '';
    }
    const { type, text, content, attrs } = node;
    const isKnown = ['text', 'hardBreak', 'paragraph'].includes(String(type));
    if (!isKnown || !isBare(node) || (type === 'paragraph' && depth > 1))
      isPlain = false;
    if (type === 'text') return typeof text === 'string' ? text : '';
    if (type === 'hardBreak') return '\n';
    if (!Array.isArray(content)) {
      const name = isNode(attrs) ? (attrs.label ?? attrs.displayName) : null;
      return typeof name === 'string' ? name : '';
    }
    const isLine = content.every(
      (one) =>
        isNode(one) && ['text', 'hardBreak', 'mention'].includes(`${one.type}`)
    );
    return content.map((one) => read(one, depth + 1)).join(isLine ? '' : '\n');
  };
  const content = Array.isArray(root.content) ? root.content : [];
  const text = content.map((one) => read(one, 1)).join('\n');
  return { text: text.trim(), isPlain };
}
