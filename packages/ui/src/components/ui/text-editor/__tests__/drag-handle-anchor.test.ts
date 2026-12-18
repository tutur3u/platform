import { Editor, type JSONContent } from '@tiptap/core';
import { defaultRules } from '@tiptap/extension-drag-handle';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  BLOCK_DRAG_NESTING,
  HANDLE_GAP,
  handleAnchorRect,
  markerGutter,
  measureFirstLine,
} from '../drag-handle-anchor';
import { getEditorExtensions } from '../extensions';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('handleAnchorRect', () => {
  it('centres on the first line, not the whole block', () => {
    const rect = handleAnchorRect(
      { left: 100, top: 50, height: 120 },
      { top: 58, height: 40 },
      0
    );
    expect(rect.left).toBe(100 - HANDLE_GAP);
    expect(rect.top).toBe(58);
    expect(rect.height).toBe(40);
    expect(rect.width).toBe(0);
  });

  it('clears the list marker gutter', () => {
    const rect = handleAnchorRect(
      { left: 124, top: 10, height: 28 },
      { top: 14, height: 20 },
      24
    );
    expect(rect.left).toBe(124 - 24 - HANDLE_GAP);
  });

  it('sits by the top edge of a block without text lines, such as a table', () => {
    const rect = handleAnchorRect({ left: 0, top: 200, height: 300 }, null, 0);
    expect(rect.top).toBe(200);
    expect(rect.height).toBe(32);
  });
});

describe('markerGutter', () => {
  it('measures the bullet room of a list item', () => {
    document.body.innerHTML =
      '<ul style="margin-left: 24px; padding-left: 2px"><li style="display: list-item">x</li></ul>';
    const li = document.querySelector('li') as HTMLElement;
    expect(markerGutter(li)).toBe(26);
  });

  it('is zero for markerless items and other blocks', () => {
    document.body.innerHTML =
      '<ul style="margin-left: 24px"><li style="display: flex">task</li></ul><p>text</p>';
    expect(markerGutter(document.querySelector('li') as HTMLElement)).toBe(0);
    expect(markerGutter(document.querySelector('p') as HTMLElement)).toBe(0);
  });
});

describe('measureFirstLine', () => {
  it('measures the first character, skipping controls such as a checkbox label', () => {
    document.body.innerHTML =
      '<div id="item"><label contenteditable="false">Done</label><div><p>  Write tests</p></div></div>';
    const measured: string[] = [];
    // jsdom has no layout, so Range has no geometry methods to spy on.
    const proto = Range.prototype as unknown as Record<string, unknown>;
    const original = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: Range) {
      measured.push(this.toString());
      return new DOMRect(0, 70, 8, 22);
    };
    onTestFinished(() => {
      proto.getBoundingClientRect = original;
    });

    const line = measureFirstLine(
      document.getElementById('item') as HTMLElement
    );

    expect(measured).toEqual(['W']);
    expect(line).toEqual({ top: 70, height: 22 });
  });

  it('falls back to the line height of an empty block', () => {
    document.body.innerHTML =
      '<p id="empty" style="line-height: 28px; padding-top: 3px"></p>';
    const element = document.getElementById('empty') as HTMLElement;
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 100, 600, 34)
    );

    expect(measureFirstLine(element)).toEqual({ top: 103, height: 28 });
  });

  it('has no first line for tables', () => {
    document.body.innerHTML =
      '<div class="tableWrapper"><table><tbody><tr><td>a</td></tr></tbody></table></div>';
    expect(
      measureFirstLine(document.querySelector('.tableWrapper') as HTMLElement)
    ).toBe(null);
  });
});

describe('BLOCK_DRAG_NESTING', () => {
  const paragraph = (text: string): JSONContent => ({
    type: 'paragraph',
    content: [{ type: 'text', text }],
  });

  function createEditor() {
    const editor = new Editor({
      extensions: getEditorExtensions(),
      content: {
        type: 'doc',
        content: [
          paragraph('top'),
          {
            type: 'bulletList',
            content: [{ type: 'listItem', content: [paragraph('item')] }],
          },
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [{ type: 'tableCell', content: [paragraph('cell')] }],
              },
            ],
          },
          {
            type: 'details',
            content: [
              {
                type: 'detailsSummary',
                content: [{ type: 'text', text: 'toggle title' }],
              },
              { type: 'detailsContent', content: [paragraph('toggle body')] },
            ],
          },
        ],
      },
    });
    onTestFinished(() => editor.destroy());
    return editor;
  }

  /**
   * The block the grip follows with the pointer in `text`, ranked the way the
   * drag handle ranks the pointer's ancestors: default rules plus ours, from
   * a base of 1000, excluded at zero or below, the deepest winning a tie.
   */
  function dragTarget(editor: Editor, text: string) {
    let pos = -1;
    editor.state.doc.descendants((node, at) => {
      if (pos < 0 && node.isText && node.text === text) pos = at + 1;
    });
    const $pos = editor.state.doc.resolve(pos);
    const rules = [...defaultRules, ...(BLOCK_DRAG_NESTING.rules ?? [])];
    const ranked: { name: string; score: number; depth: number }[] = [];
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const parent = $pos.node(depth - 1);
      const index = $pos.index(depth - 1);
      const context = {
        node: $pos.node(depth),
        pos: $pos.before(depth),
        depth,
        parent,
        index,
        isFirst: index === 0,
        isLast: index === parent.childCount - 1,
        $pos,
        view: editor.view,
      };
      // The library stops at the first rule that reaches zero; summing them
      // all is the same while no rule returns a negative deduction.
      let score = 1000;
      for (const rule of rules) score -= rule.evaluate(context);
      if (score > 0)
        ranked.push({ name: context.node.type.name, score, depth });
    }
    ranked.sort((a, b) => b.score - a.score || b.depth - a.depth);
    return ranked[0]?.name;
  }

  it('leaves every block reachable with edge detection off', () => {
    expect(BLOCK_DRAG_NESTING.allowedContainers).toBeUndefined();
    expect(BLOCK_DRAG_NESTING.edgeDetection).toBe('none');
    const editor = createEditor();
    expect(dragTarget(editor, 'top')).toBe('paragraph');
    expect(dragTarget(editor, 'item')).toBe('listItem');
  });

  it('drags the table as a whole, never the content of a cell', () => {
    expect(dragTarget(createEditor(), 'cell')).toBe('table');
  });

  it('drags a whole toggle by its title, and a block in its body alone', () => {
    const editor = createEditor();
    expect(dragTarget(editor, 'toggle title')).toBe('details');
    expect(dragTarget(editor, 'toggle body')).toBe('paragraph');
  });
});
