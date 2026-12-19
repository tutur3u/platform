import { Extension } from '@tiptap/core';
import { isHistoryTransaction } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from '@tiptap/pm/state';
import {
  AttrStep,
  canJoin,
  Mapping,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
  StepMap,
} from '@tiptap/pm/transform';

const JOINABLE_LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);

/** Meta key y-prosemirror sets on transactions that apply remote updates. */
const Y_SYNC_META_KEY = 'y-sync$';

export const listJoinPluginKey = new PluginKey('listJoin');

/**
 * A transaction that brings in content rather than editing it: a remote
 * collaboration update, or the editor syncing to stored content (Tiptap's
 * `setContent` without an update event), or an undo or redo. Joins there
 * would change the document without saving it, and the author's own edit
 * already made them. History restores an earlier state as it was: an undo
 * that removes a block between two lists stored apart leaves them apart, and
 * a redo replays the join that was recorded with the edit.
 */
function isContentSync(tr: Transaction): boolean {
  // Plugins append follow-up transactions to syncs too (a trailing
  // paragraph, for one); judge those by the transaction they follow.
  const root =
    (tr.getMeta('appendedTransaction') as Transaction | undefined) ?? tr;
  if (root.getMeta('preventUpdate') === true) return true;
  if (isHistoryTransaction(root)) return true;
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
 * Whether the lists meeting at `pos` in the new document could already have
 * joined there before the edit. The boundary existed in the old document only
 * when the edit neither inserted content beside it (the inverse mapping
 * deletes nothing on either side) nor removed content at it (both sides of
 * the boundary map to one old position). An ordered list that did not
 * continue the numbering before could not join, so a new start that
 * continues it counts as the edit bringing the pair together.
 */
function wasAdjacentBefore(
  oldDoc: ProseMirrorNode,
  inverse: Mapping,
  pos: number
): boolean {
  const mapped = inverse.mapResult(pos);
  if (mapped.deletedBefore || mapped.deletedAfter) return false;
  if (inverse.map(pos, -1) !== inverse.map(pos, 1)) return false;
  const $pos = oldDoc.resolve(mapped.pos);
  const before = $pos.nodeBefore;
  const after = $pos.nodeAfter;
  return (
    !!before &&
    !!after &&
    JOINABLE_LIST_TYPES.has(after.type.name) &&
    before.type === after.type &&
    continuesNumbering(before, after)
  );
}

/**
 * Whether a step rewraps one node in place with a node of the same type,
 * keeping its content: the shape `setNodeMarkup` produces for an attribute
 * change.
 */
function isMarkupOnly(
  step: ReplaceAroundStep,
  before: ProseMirrorNode
): boolean {
  const node = step.slice.content.firstChild;
  return (
    step.insert === 1 &&
    step.gapFrom === step.from + 1 &&
    step.gapTo === step.to - 1 &&
    step.slice.size === 2 &&
    step.slice.openStart === 0 &&
    step.slice.openEnd === 0 &&
    step.slice.content.childCount === 1 &&
    node?.type === before.nodeAt(step.from)?.type
  );
}

/**
 * The map of a local step, narrowed to the structure it changed. A step that
 * only changes one node's attributes, keeping its type, changes no structure.
 * A replacement that leaves its first or last replaced children (of the
 * parent it replaces in) equal changed only the children between them.
 * Positions outside the step map as the real map does; positions inside the
 * equal children stay on those children instead of collapsing to the edges,
 * which is just as valid a mapping between the same two documents.
 */
function structuralMap(step: Step, before: ProseMirrorNode): StepMap {
  if (step instanceof ReplaceAroundStep)
    return isMarkupOnly(step, before) ? StepMap.empty : step.getMap();
  if (!(step instanceof ReplaceStep)) return step.getMap();

  const previous = before.slice(step.from, step.to);
  const { slice } = step;
  if (
    previous.openStart ||
    previous.openEnd ||
    slice.openStart ||
    slice.openEnd
  )
    return step.getMap();
  const oldNodes = previous.content;
  const newNodes = slice.content;
  let lead = 0;
  let leadSize = 0;
  const shortest = Math.min(oldNodes.childCount, newNodes.childCount);
  while (lead < shortest && oldNodes.child(lead).eq(newNodes.child(lead))) {
    leadSize += oldNodes.child(lead).nodeSize;
    lead += 1;
  }
  let trailSize = 0;
  for (
    let trail = 1;
    trail <= shortest - lead &&
    oldNodes
      .child(oldNodes.childCount - trail)
      .eq(newNodes.child(newNodes.childCount - trail));
    trail += 1
  ) {
    trailSize += oldNodes.child(oldNodes.childCount - trail).nodeSize;
  }
  const start = step.from + leadSize;
  const oldSize = oldNodes.size - leadSize - trailSize;
  const newSize = newNodes.size - leadSize - trailSize;
  if (oldSize === 0 && newSize === 0) return StepMap.empty;
  return new StepMap([start, oldSize, newSize]);
}

/**
 * The ordered list whose attributes a local step changes in place, keeping
 * its type and content. Its numbering decides whether it joins its
 * neighbours, so both of its boundaries count as edited, although the step
 * changes no structure.
 */
function orderedListAttrChange(
  step: Step,
  before: ProseMirrorNode
): { from: number; to: number } | null {
  let pos: number;
  if (step instanceof AttrStep) pos = step.pos;
  else if (step instanceof ReplaceAroundStep) {
    if (!isMarkupOnly(step, before)) return null;
    pos = step.from;
  } else return null;
  const node = before.nodeAt(pos);
  if (node?.type.name !== 'orderedList') return null;
  return { from: pos, to: pos + node.nodeSize };
}

/**
 * Joins adjacent lists of the same type, the way a word processor treats them
 * as one list. Runs after local edits only: remote collaboration updates
 * already carry the author's join, and joining them again on every client
 * would apply the same structural edit twice. A sync to stored content is
 * not an edit either; a join there would change the document unsaved.
 */
export function joinAdjacentLists(
  transactions: readonly Transaction[],
  oldState: EditorState,
  newState: EditorState
): Transaction | null {
  // The ranges local steps changed, carried forward into the new document.
  // A content diff would not do: it descends into an inserted list that
  // shares its neighbours' markup and stops short of the boundaries it made.
  const mapping = new Mapping();
  let from = Number.POSITIVE_INFINITY;
  let to = Number.NEGATIVE_INFINITY;
  for (const tr of transactions) {
    const local = tr.docChanged && !isContentSync(tr);
    tr.steps.forEach((step, index) => {
      const before = tr.docs[index] as ProseMirrorNode;
      const map = local
        ? structuralMap(step, before)
        : (tr.mapping.maps[index] as StepMap);
      if (from <= to) {
        from = map.map(from, -1);
        to = map.map(to, 1);
      }
      if (local) {
        map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
          from = Math.min(from, newStart);
          to = Math.max(to, newEnd);
        });
        // An attribute step keeps every position, so its range in the old
        // document is its range after the step.
        const renumbered = orderedListAttrChange(step, before);
        if (renumbered) {
          from = Math.min(from, renumbered.from);
          to = Math.max(to, renumbered.to);
        }
      }
      mapping.appendMap(map);
    });
  }
  if (from > to) return null;

  // Only pairs the edit brought together: ticking a task or changing an
  // item's attributes next to two lists stored apart leaves them apart.
  const inverse = mapping.invert();
  const joins = findAdjacentListJoins(newState.doc, from, to).filter(
    (pos) => !wasAdjacentBefore(oldState.doc, inverse, pos)
  );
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
