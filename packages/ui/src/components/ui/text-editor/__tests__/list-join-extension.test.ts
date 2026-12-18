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
  });
});
