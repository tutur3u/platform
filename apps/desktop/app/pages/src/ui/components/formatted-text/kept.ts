import type { JSONContent } from '@tiptap/core';
import type { Mark, Node, Schema } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';

/**
 * The stored text has the form of the web's editor. What this page has no part for (a picture, a person
 * that is mentioned, something from a newer version) is carried whole inside a part of its own, and goes
 * back exactly as it came. So opening and saving never loses it, and nothing in it is fetched.
 */
export const KEPT_BLOCK = 'keptBlock';
export const KEPT_INLINE = 'keptInline';
export const KEPT_MARKS = 'keptMarks';
/** Attributes of a known part that this page doesn't know. */
export const MORE = 'more';
const OWN = new Set([KEPT_BLOCK, KEPT_INLINE, KEPT_MARKS]);

type Values = Record<string, unknown>;
type StoredMark = NonNullable<JSONContent['marks']>[number];
const knows = (attrs: object | undefined, given: Values | undefined | null) =>
  Object.keys(given ?? {}).every(
    (name) => name !== MORE && Object.hasOwn(attrs ?? {}, name)
  );

function shownNode(
  node: JSONContent,
  schema: Schema,
  inline: boolean
): JSONContent {
  const name = node.type ?? '';
  const type =
    Object.hasOwn(schema.nodes, name) && !OWN.has(name)
      ? schema.nodes[name]
      : undefined;
  if (!type || type.isInline !== inline)
    return { type: inline ? KEPT_INLINE : KEPT_BLOCK, attrs: { node } };
  const shown: JSONContent = { ...node };
  if (node.attrs && !knows(type.spec.attrs, node.attrs)) {
    const known = Object.entries(node.attrs).filter(
      ([key]) => key !== MORE && Object.hasOwn(type.spec.attrs ?? {}, key)
    );
    const more = Object.entries(node.attrs).filter(
      ([key]) => key === MORE || !Object.hasOwn(type.spec.attrs ?? {}, key)
    );
    shown.attrs = {
      ...Object.fromEntries(known),
      [MORE]: Object.fromEntries(more),
    };
  }
  if (node.marks) {
    const isKnown = ({ type: mark, attrs }: StoredMark) =>
      Object.hasOwn(schema.marks, mark) &&
      !OWN.has(mark) &&
      knows(schema.marks[mark]?.spec.attrs, attrs);
    const others = node.marks.filter((mark) => !isKnown(mark));
    shown.marks = node.marks.filter(isKnown);
    if (others.length)
      shown.marks.push({ type: KEPT_MARKS, attrs: { marks: others } });
  }
  if (node.content)
    shown.content = node.content.map((child) =>
      shownNode(child, schema, type.inlineContent)
    );
  return shown;
}

function storedNode(node: JSONContent): JSONContent {
  if (node.type === KEPT_BLOCK || node.type === KEPT_INLINE)
    return node.attrs?.node as JSONContent;
  const stored: JSONContent = { ...node };
  if (node.attrs) {
    const { [MORE]: more, ...attrs } = node.attrs as Values;
    const all = { ...attrs, ...(more as Values | null) };
    if (Object.keys(all).length) stored.attrs = all;
    else delete stored.attrs;
  }
  if (node.marks)
    stored.marks = node.marks.flatMap((mark) =>
      mark.type === KEPT_MARKS ? (mark.attrs?.marks as StoredMark[]) : [mark]
    );
  if (node.content) stored.content = node.content.map(storedNode);
  return stored;
}

const EMPTY: JSONContent = { type: 'doc', content: [] };

/** The text as the page can show it, or null if it isn't built like one. Such a text is never written over. */
export function toPage(stored: unknown, schema: Schema): JSONContent | null {
  try {
    const given = (
      typeof stored === 'string' ? JSON.parse(stored) : stored
    ) as JSONContent;
    if (given?.type !== 'doc') return null;
    const page = shownNode(
      given.content?.length
        ? given
        : { ...given, content: [{ type: 'paragraph' }] },
      schema,
      false
    );
    schema.nodeFromJSON(page).check();
    return page;
  } catch {
    return null;
  }
}

/** The text as it is stored. An empty page is an empty document, as on the web. */
export function toStored(page: JSONContent): JSONContent {
  const stored = storedNode(page);
  const [first, ...others] = stored.content ?? [];
  const isEmpty =
    !first ||
    (others.length === 0 &&
      first.type === 'paragraph' &&
      !first.content?.length);
  if (!isEmpty) return stored;
  return stored.attrs ? { ...stored, content: [] } : EMPTY;
}

/**
 * Whether somebody changed the text. The editor also adds an empty last line by itself, as soon as the text has the
 * focus. That alone is nothing to save; it goes along with the next real change.
 */
export const isWritten = ({ docChanged }: Pick<Transaction, 'docChanged'>) =>
  docChanged;

/** Whether two parts carry the same, whatever the order of their names. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    !a ||
    !b ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const [left, right] = [a as Values, b as Values];
  const names = Object.keys(left);
  return (
    names.length === Object.keys(right).length &&
    names.every(
      (name) => Object.hasOwn(right, name) && same(left[name], right[name])
    )
  );
}

export type Kept = Pick<Node | Mark, 'attrs'>;
/** What was kept, for the word it is shown with. */
export const keptOf = ({ attrs }: Kept) => attrs.node as JSONContent;
