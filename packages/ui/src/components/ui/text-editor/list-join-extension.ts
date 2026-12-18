import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from '@tiptap/pm/state';
import { canJoin } from '@tiptap/pm/transform';

const JOINABLE_LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);

/** Meta key y-prosemirror sets on transactions that apply remote updates. */
const Y_SYNC_META_KEY = 'y-sync$';

export const listJoinPluginKey = new PluginKey('listJoin');

function isRemoteSync(tr: Transaction): boolean {
  // Plugins append follow-up transactions to remote updates too (a trailing
  // paragraph, for one); judge those by the transaction they follow.
  const root =
    (tr.getMeta('appendedTransaction') as Transaction | undefined) ?? tr;
  const meta = root.getMeta(Y_SYNC_META_KEY) as
    | { isChangeOrigin?: boolean }
    | undefined;
  return meta?.isChangeOrigin === true;
}

/**
 * An ordered list whose explicit start does not continue the list before it
 * was restarted on purpose, so it stays separate.
 */
function continuesNumbering(previous: ProseMirrorNode, next: ProseMirrorNode) {
  if (next.type.name !== 'orderedList') return true;
  const start = Number(next.attrs.start ?? 1);
  return (
    start === 1 ||
    start === Number(previous.attrs.start ?? 1) + previous.childCount
  );
}

function collectJoinsIn(
  parent: ProseMirrorNode,
  contentStart: number,
  window: { start: number; end: number },
  joins: number[]
) {
  let offset = 0;
  let previous: ProseMirrorNode | null = null;
  parent.forEach((child) => {
    const boundary = contentStart + offset;
    if (
      previous &&
      boundary >= window.start &&
      boundary <= window.end &&
      JOINABLE_LIST_TYPES.has(child.type.name) &&
      previous.type === child.type &&
      continuesNumbering(previous, child)
    ) {
      joins.push(boundary);
    }
    previous = child;
    offset += child.nodeSize;
  });
}

/**
 * Positions between two sibling lists of the same type whose boundary lies in
 * the changed region of `doc`, deepest and last first so joining one keeps
 * the others valid. Pairs elsewhere (from a remote edit, or stored that way)
 * are left alone, so an unrelated keystroke never restructures them.
 */
export function findAdjacentListJoins(
  doc: ProseMirrorNode,
  from: number,
  to: number
): number[] {
  const joins: number[] = [];
  const window = {
    start: Math.max(0, from - 1),
    end: Math.min(doc.content.size, to + 1),
  };
  collectJoinsIn(doc, 0, window, joins);
  doc.nodesBetween(window.start, window.end, (node, pos) => {
    if (node.isTextblock || node.isLeaf) return false;
    collectJoinsIn(node, pos + 1, window, joins);
    return true;
  });
  return [...new Set(joins)].sort((a, b) => b - a);
}

/**
 * Joins adjacent lists of the same type, the way a word processor treats them
 * as one list. Runs after local edits only: remote collaboration updates
 * already carry the author's join, and joining them again on every client
 * would apply the same structural edit twice.
 */
export function joinAdjacentLists(
  transactions: readonly Transaction[],
  oldState: EditorState,
  newState: EditorState
): Transaction | null {
  const local = transactions.filter((tr) => tr.docChanged && !isRemoteSync(tr));
  if (local.length === 0) return null;

  const from = oldState.doc.content.findDiffStart(newState.doc.content);
  if (from == null) return null;
  const diffEnd = oldState.doc.content.findDiffEnd(newState.doc.content);
  const to = Math.max(from, diffEnd?.b ?? newState.doc.content.size);

  const joins = findAdjacentListJoins(newState.doc, from, to);
  if (joins.length === 0) return null;

  const tr = newState.tr;
  for (const pos of joins) {
    if (canJoin(tr.doc, pos)) tr.join(pos);
  }
  return tr.docChanged ? tr : null;
}

export const ListJoin = Extension.create({
  name: 'listJoin',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: listJoinPluginKey,
        appendTransaction: joinAdjacentLists,
      }),
    ];
  },
});
