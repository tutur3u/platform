import type { Editor } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';

export interface Place { pos: number; node: Node; index: number }

/** The top part of the page at a position. */
export function placeAt(editor: Editor, pos: number): Place | null {
  const { doc } = editor.state;
  const { index, node, offset } = doc.childAfter(Math.max(0, Math.min(pos, doc.content.size)));
  return node ? { pos: offset, node, index } : null;
}

/** The part the caret or the selection is in. */
export const currentPlace = (editor: Editor) => placeAt(editor, editor.state.selection.$from.depth ? editor.state.selection.$from.before(1) : editor.state.selection.from);

export function canMove(editor: Editor, place: Place, way: -1 | 1) {
  const next = place.index + way;
  const { doc } = editor.state;
  // The empty line the page keeps at its end is not a place to move past.
  return next >= 0 && next < doc.childCount && !(way === 1 && next === doc.childCount - 1 && doc.child(next).type.name === 'paragraph' && !doc.child(next).childCount);
}

export function movePart(editor: Editor, place: Place, way: -1 | 1) {
  if (!canMove(editor, place, way)) return false;
  const { state, view } = editor;
  const other = state.doc.child(place.index + way);
  const to = way < 0 ? place.pos - other.nodeSize : place.pos + other.nodeSize;
  const offset = state.selection.from - place.pos;
  const tr = state.tr.delete(place.pos, place.pos + place.node.nodeSize).insert(to, place.node);
  tr.setSelection(place.node.isAtom ? NodeSelection.create(tr.doc, to) : offset >= 0 && offset <= place.node.nodeSize ? TextSelection.near(tr.doc.resolve(to + offset)) : Selection.near(tr.doc.resolve(to + 1)));
  view.dispatch(tr.scrollIntoView());
  return true;
}

export function copyPart(editor: Editor, place: Place) {
  const to = place.pos + place.node.nodeSize;
  const tr = editor.state.tr.insert(to, place.node);
  tr.setSelection(place.node.isAtom ? NodeSelection.create(tr.doc, to) : Selection.near(tr.doc.resolve(to + 1)));
  editor.view.dispatch(tr.scrollIntoView());
}

/** Takes a part out and returns the way to put it back, wherever the rest of the page went meanwhile. */
export function removePart(editor: Editor, place: Place) {
  const { node, index } = place;
  editor.view.dispatch(editor.state.tr.delete(place.pos, place.pos + node.nodeSize));
  return () => {
    if (editor.isDestroyed) return;
    const { doc, tr } = editor.state;
    let pos = 0;
    for (let at = 0; at < Math.min(index, doc.childCount); at++) pos += doc.child(at).nodeSize;
    editor.view.dispatch(tr.insert(pos, node).scrollIntoView());
  };
}
