import { Editor } from '@tiptap/core';
import type { JSONContent } from '@tiptap/react';
import { afterEach, describe, expect, it } from 'vitest';
import { getEditorExtensions } from '../extensions';

const editors: Editor[] = [];

function createEditor(content: JSONContent) {
  const editor = new Editor({ content, extensions: getEditorExtensions() });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

const paragraph = (text: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const item = (text: string, nested?: JSONContent): JSONContent => ({
  type: 'listItem',
  content: nested ? [paragraph(text), nested] : [paragraph(text)],
});

const list = (type: string, ...items: string[]): JSONContent => ({
  type,
  content: items.map((text) => item(text)),
});

/** Top-level node types, without the empty paragraph the editor keeps last. */
function topLevelTypes(editor: Editor) {
  const nodes = editor.getJSON().content ?? [];
  const last = nodes.at(-1);
  const trailing = last?.type === 'paragraph' && !last.content?.length;
  return (trailing ? nodes.slice(0, -1) : nodes).map((node) => node.type);
}

function itemTexts(node: JSONContent | undefined): string[] {
  return (node?.content ?? []).map(
    (listItem) => listItem.content?.[0]?.content?.[0]?.text ?? ''
  );
}

/** Range of the top-level child at `index`. */
function childRange(editor: Editor, index: number) {
  let from = 0;
  for (let i = 0; i < index; i++) from += editor.state.doc.child(i).nodeSize;
  return { from, to: from + editor.state.doc.child(index).nodeSize };
}

describe('ListJoin', () => {
  it('merges two bullet lists when the paragraph between them is deleted', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('bulletList', 'one', 'two'),
        paragraph('gap'),
        list('bulletList', 'three'),
      ],
    });

    editor.commands.deleteRange(childRange(editor, 1));

    expect(topLevelTypes(editor)).toEqual(['bulletList']);
    expect(itemTexts(editor.getJSON().content?.[0])).toEqual([
      'one',
      'two',
      'three',
    ]);
  });

  it('leaves adjacent lists outside the edited region alone', () => {
    // Stored that way, or left by a remote edit: typing elsewhere must not
    // restructure them, or two clients could join the same pair twice.
    const editor = createEditor({
      type: 'doc',
      content: [
        list('bulletList', 'one'),
        list('bulletList', 'two'),
        paragraph('elsewhere'),
      ],
    });

    const { to } = childRange(editor, 2);
    editor.commands.insertContentAt(to - 1, ' typed');

    expect(topLevelTypes(editor)).toEqual([
      'bulletList',
      'bulletList',
      'paragraph',
    ]);
  });

  it('leaves two adjacent task lists apart when an item is ticked', () => {
    const task = (text: string): JSONContent => ({
      type: 'taskItem',
      attrs: { checked: false },
      content: [paragraph(text)],
    });
    const editor = createEditor({
      type: 'doc',
      content: [
        { type: 'taskList', content: [task('first list')] },
        { type: 'taskList', content: [task('second list')] },
      ],
    });

    // The last item of the first list sits right before the boundary, so a
    // join keyed on the edited range alone would merge the two lists.
    const itemPos = 1;
    editor.commands.command(({ tr }) => {
      const node = tr.doc.nodeAt(itemPos);
      tr.setNodeMarkup(itemPos, undefined, { ...node?.attrs, checked: true });
      return true;
    });

    expect(topLevelTypes(editor)).toEqual(['taskList', 'taskList']);
    expect(editor.state.doc.child(0).child(0).attrs.checked).toBe(true);
  });

  // Regression guard, not proof of the edit-range rule: the content-diff
  // implementation passes it too. It pins the removed-at-the-boundary case of
  // `wasAdjacentBefore`: the b|c boundary existed before, and the join must
  // not be skipped because a|c maps back onto it.
  it('joins the lists left touching when a list is deleted with what is before it', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('bulletList', 'a'),
        paragraph('gap'),
        list('bulletList', 'b'),
        list('bulletList', 'c'),
      ],
    });

    editor.commands.deleteRange({
      from: childRange(editor, 1).from,
      to: childRange(editor, 2).to,
    });

    expect(topLevelTypes(editor)).toEqual(['bulletList']);
    expect(itemTexts(editor.getJSON().content?.[0])).toEqual(['a', 'c']);
  });

  it('joins a list inserted between two lists stored apart', () => {
    const editor = createEditor({
      type: 'doc',
      content: [list('bulletList', 'one'), list('bulletList', 'three')],
    });

    editor.commands.insertContentAt(
      childRange(editor, 0).to,
      list('bulletList', 'two')
    );

    expect(topLevelTypes(editor)).toEqual(['bulletList']);
    expect(itemTexts(editor.getJSON().content?.[0])).toEqual([
      'one',
      'two',
      'three',
    ]);
  });

  it('keeps two lists stored apart apart when both are wrapped together', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('bulletList', 'one'),
        list('bulletList', 'two'),
        paragraph('after'),
      ],
    });

    editor
      .chain()
      .setTextSelection({ from: 3, to: childRange(editor, 1).to - 3 })
      .wrapIn('blockquote')
      .run();

    const quote = editor.getJSON().content?.[0];
    expect(quote?.type).toBe('blockquote');
    expect(quote?.content?.map((node) => node.type)).toEqual([
      'bulletList',
      'bulletList',
    ]);
  });

  it('leaves lists stored apart alone when the editor syncs to stored content', () => {
    const stored: JSONContent = {
      type: 'doc',
      content: [
        list('bulletList', 'one'),
        list('bulletList', 'two'),
        paragraph('before'),
      ],
    };
    const editor = createEditor(stored);

    editor.commands.setContent(stored, { emitUpdate: false });
    expect(topLevelTypes(editor)).toEqual([
      'bulletList',
      'bulletList',
      'paragraph',
    ]);

    // Another tab saved a list between them: the sync brings both boundaries
    // into the changed range, and must still leave all three lists apart.
    editor.commands.setContent(
      {
        ...stored,
        content: [
          list('bulletList', 'one'),
          list('bulletList', 'inserted'),
          list('bulletList', 'two'),
          paragraph('before'),
        ],
      },
      { emitUpdate: false }
    );
    expect(topLevelTypes(editor)).toEqual([
      'bulletList',
      'bulletList',
      'bulletList',
      'paragraph',
    ]);
  });

  it('leaves lists stored apart alone when a sync changes one of them', () => {
    const task = (text: string, checked: boolean): JSONContent => ({
      type: 'taskItem',
      attrs: { checked },
      content: [paragraph(text)],
    });
    const stored = (checked: boolean): JSONContent => ({
      type: 'doc',
      content: [
        { type: 'taskList', content: [task('first list', false)] },
        { type: 'taskList', content: [task('second list', checked)] },
        paragraph('after'),
      ],
    });
    const editor = createEditor(stored(false));

    // Another tab ticked the task in the second list and saved.
    editor.commands.setContent(stored(true), { emitUpdate: false });

    expect(topLevelTypes(editor)).toEqual([
      'taskList',
      'taskList',
      'paragraph',
    ]);
    expect(editor.state.doc.child(1).child(0).attrs.checked).toBe(true);
  });

  it('leaves lists stored apart alone when replaced content keeps them', () => {
    // A markdown import replaces the whole document as an edit; only the
    // blocks it changes count as changed.
    const imported = (last: string): JSONContent => ({
      type: 'doc',
      content: [
        list('bulletList', 'one'),
        list('bulletList', 'two'),
        paragraph(last),
      ],
    });
    const editor = createEditor(imported('before'));

    editor.commands.setContent(imported('after'), { emitUpdate: true });

    expect(topLevelTypes(editor)).toEqual([
      'bulletList',
      'bulletList',
      'paragraph',
    ]);
  });

  it('leaves two lists stored apart alone when one changes its attributes', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        { ...list('orderedList', 'five'), attrs: { start: 5 } },
        list('orderedList', 'one'),
      ],
    });

    editor.commands.command(({ tr }) => {
      tr.setNodeMarkup(0, undefined, { ...tr.doc.child(0).attrs, start: 1 });
      return true;
    });

    expect(topLevelTypes(editor)).toEqual(['orderedList', 'orderedList']);
    expect(editor.state.doc.child(0).attrs.start).toBe(1);
  });

  it('joins an ordered list stored apart once its start continues the list before it', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('orderedList', 'one', 'two'),
        { ...list('orderedList', 'three'), attrs: { start: 5 } },
        paragraph('after'),
      ],
    });

    const second = childRange(editor, 1).from;
    editor.commands.command(({ tr }) => {
      tr.setNodeMarkup(second, undefined, {
        ...tr.doc.nodeAt(second)?.attrs,
        start: 3,
      });
      return true;
    });

    expect(topLevelTypes(editor)).toEqual(['orderedList', 'paragraph']);
    expect(itemTexts(editor.getJSON().content?.[0])).toEqual([
      'one',
      'two',
      'three',
    ]);
  });

  it('joins an ordered list whose start attribute alone is set to continue', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        paragraph('before'),
        { ...list('orderedList', 'five'), attrs: { start: 5 } },
        list('orderedList', 'one'),
      ],
    });

    // The first list now restarts at 1, so the second (start 1) is joinable.
    // It was joinable before too: a pair stored apart stays apart.
    const first = childRange(editor, 1).from;
    editor.commands.command(({ tr }) => {
      tr.setNodeAttribute(first, 'start', 1);
      return true;
    });
    expect(topLevelTypes(editor)).toEqual([
      'paragraph',
      'orderedList',
      'orderedList',
    ]);

    // Restarting the second list at 7 keeps it apart; continuing at 2 joins.
    const second = childRange(editor, 2).from;
    editor.commands.command(({ tr }) => {
      tr.setNodeAttribute(second, 'start', 7);
      return true;
    });
    expect(topLevelTypes(editor)).toEqual([
      'paragraph',
      'orderedList',
      'orderedList',
    ]);
    editor.commands.command(({ tr }) => {
      tr.setNodeAttribute(childRange(editor, 2).from, 'start', 2);
      return true;
    });
    expect(topLevelTypes(editor)).toEqual(['paragraph', 'orderedList']);
    expect(itemTexts(editor.getJSON().content?.[1])).toEqual(['five', 'one']);
  });

  it('keeps an ordered list that restarts its numbering separate', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('orderedList', 'one', 'two'),
        paragraph('gap'),
        { ...list('orderedList', 'five'), attrs: { start: 5 } },
      ],
    });

    editor.commands.deleteRange(childRange(editor, 1));

    expect(topLevelTypes(editor)).toEqual(['orderedList', 'orderedList']);
  });

  it('merges a pasted list into the list it lands next to', () => {
    const editor = createEditor({
      type: 'doc',
      content: [list('orderedList', 'first'), paragraph('after')],
    });

    editor.commands.insertContentAt(
      childRange(editor, 0).to,
      list('orderedList', 'second', 'third')
    );

    expect(topLevelTypes(editor)).toEqual(['orderedList', 'paragraph']);
    expect(itemTexts(editor.getJSON().content?.[0])).toEqual([
      'first',
      'second',
      'third',
    ]);
  });

  it('merges lists left adjacent after a block is dragged away', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        paragraph('top'),
        list('bulletList', 'a'),
        paragraph('moved'),
        list('bulletList', 'b'),
      ],
    });

    const source = childRange(editor, 2).from;
    const target = childRange(editor, 0).from;
    expect(
      editor.commands.moveNodeToPosition({
        sourcePos: source,
        targetPos: target,
        dropZone: 'before',
      })
    ).toBe(true);

    expect(topLevelTypes(editor)).toEqual([
      'paragraph',
      'paragraph',
      'bulletList',
    ]);
    expect(itemTexts(editor.getJSON().content?.[2])).toEqual(['a', 'b']);
  });

  it('merges adjacent nested lists inside a list item', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                paragraph('parent'),
                list('bulletList', 'child 1'),
                paragraph('gap'),
                list('bulletList', 'child 2'),
              ],
            },
          ],
        },
      ],
    });

    // doc > bulletList(0) > listItem(1) > [p(2..), list, p, list]
    let gapFrom = 2;
    const listItem = editor.state.doc.child(0).child(0);
    gapFrom += listItem.child(0).nodeSize + listItem.child(1).nodeSize;
    editor.commands.deleteRange({
      from: gapFrom,
      to: gapFrom + listItem.child(2).nodeSize,
    });

    const doc: JSONContent = editor.getJSON();
    const parent = doc.content?.[0]?.content?.[0];
    expect(parent?.content?.map((node) => node.type)).toEqual([
      'paragraph',
      'bulletList',
    ]);
    expect(itemTexts(parent?.content?.[1])).toEqual(['child 1', 'child 2']);
  });

  it('keeps lists of different types apart', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('bulletList', 'bullet'),
        paragraph('gap'),
        list('orderedList', 'number'),
      ],
    });

    editor.commands.deleteRange(childRange(editor, 1));

    expect(topLevelTypes(editor)).toEqual(['bulletList', 'orderedList']);
  });

  it('leaves remote collaboration updates to the author that made them', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('bulletList', 'one'),
        paragraph('gap'),
        list('bulletList', 'two'),
      ],
    });

    const { from, to } = childRange(editor, 1);
    const tr = editor.state.tr.delete(from, to);
    tr.setMeta('y-sync$', { isChangeOrigin: true });
    editor.view.dispatch(tr);

    expect(topLevelTypes(editor)).toEqual(['bulletList', 'bulletList']);
  });

  it('undoes the deletion and the merge in one step', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('bulletList', 'one'),
        paragraph('gap'),
        list('bulletList', 'two'),
      ],
    });

    editor.commands.deleteRange(childRange(editor, 1));
    expect(topLevelTypes(editor)).toEqual(['bulletList']);

    editor.commands.undo();
    expect(topLevelTypes(editor)).toEqual([
      'bulletList',
      'paragraph',
      'bulletList',
    ]);

    // Regression guard: every implementation passes the redo, since history
    // replays the recorded join. It pins that the history skip keeps it.
    editor.commands.redo();
    expect(topLevelTypes(editor)).toEqual(['bulletList']);
    expect(itemTexts(editor.getJSON().content?.[0])).toEqual(['one', 'two']);
  });

  it('keeps lists stored apart apart when a paragraph inserted between them is undone', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('bulletList', 'a'),
        list('bulletList', 'c'),
        paragraph('after'),
      ],
    });

    editor.commands.insertContentAt(childRange(editor, 0).to, paragraph('b'));
    expect(topLevelTypes(editor)).toEqual([
      'bulletList',
      'paragraph',
      'bulletList',
      'paragraph',
    ]);

    editor.commands.undo();
    expect(topLevelTypes(editor)).toEqual([
      'bulletList',
      'bulletList',
      'paragraph',
    ]);
  });

  it('restores lists stored apart when a list inserted between them is undone', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        list('bulletList', 'a'),
        list('bulletList', 'c'),
        paragraph('after'),
      ],
    });

    editor.commands.insertContentAt(
      childRange(editor, 0).to,
      list('bulletList', 'b')
    );
    expect(itemTexts(editor.getJSON().content?.[0])).toEqual(['a', 'b', 'c']);

    editor.commands.undo();
    expect(topLevelTypes(editor)).toEqual([
      'bulletList',
      'bulletList',
      'paragraph',
    ]);
    expect(itemTexts(editor.getJSON().content?.[0])).toEqual(['a']);
    expect(itemTexts(editor.getJSON().content?.[1])).toEqual(['c']);
  });
});
