import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { JSONContent } from '@tiptap/core';
import { Editor } from '@tiptap/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getEditorExtensions } from '../extensions';
import { hasHeaderColumn, hasHeaderRow } from '../table-actions';
import { TableBubbleMenu, TableContextMenu } from '../table-menu';

const editors: Editor[] = [];

// jsdom has no layout; ProseMirror measures text when it scrolls or hit-tests.
beforeAll(() => {
  const emptyRects = () =>
    Object.assign([], { item: () => null }) as unknown as DOMRectList;
  const zeroRect = () => new DOMRect(0, 0, 0, 0);
  for (const proto of [Range.prototype, Text.prototype, Element.prototype]) {
    const target = proto as unknown as Record<string, unknown>;
    target.getClientRects ??= emptyRects;
    target.getBoundingClientRect ??= zeroRect;
  }
  document.elementFromPoint ??= () => null;
});

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.innerHTML = '';
});

const cell = (type: string, text: string): JSONContent => ({
  type,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const TABLE_DOC: JSONContent = {
  type: 'doc',
  content: [
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [cell('tableHeader', 'Name'), cell('tableHeader', 'Role')],
        },
        {
          type: 'tableRow',
          content: [cell('tableCell', 'Ada'), cell('tableCell', 'Lead')],
        },
      ],
    },
    { type: 'paragraph', content: [{ type: 'text', text: 'after' }] },
  ],
};

function createEditor(content: JSONContent = TABLE_DOC) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    content,
    extensions: getEditorExtensions(),
  });
  editors.push(editor);
  return editor;
}

/** Puts the caret in the text of the first cell whose text is `text`. */
function caretInCell(editor: Editor, text: string) {
  let target = -1;
  editor.state.doc.descendants((node, pos) => {
    if (target < 0 && node.isText && node.text === text) target = pos + 1;
  });
  expect(target).toBeGreaterThan(0);
  act(() => {
    editor.chain().focus().setTextSelection(target).run();
  });
}

function tableShape(editor: Editor) {
  const table = editor.state.doc.firstChild;
  expect(table?.type.name).toBe('table');
  return {
    rows: table?.childCount ?? 0,
    columns: table?.firstChild?.childCount ?? 0,
  };
}

describe('table actions', () => {
  it('reports and toggles the header row and header column', () => {
    const editor = createEditor();
    caretInCell(editor, 'Ada');

    expect(hasHeaderRow(editor)).toBe(true);
    expect(hasHeaderColumn(editor)).toBe(false);

    editor.chain().focus().toggleHeaderColumn().run();
    expect(hasHeaderColumn(editor)).toBe(true);

    editor.chain().focus().toggleHeaderRow().run();
    expect(hasHeaderRow(editor)).toBe(false);
  });

  it('reports a header column on a single-row table', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [cell('tableCell', 'Solo'), cell('tableCell', 'Pair')],
            },
          ],
        },
      ],
    });
    caretInCell(editor, 'Pair');

    expect(hasHeaderColumn(editor)).toBe(false);
    editor.chain().focus().toggleHeaderColumn().run();
    expect(hasHeaderColumn(editor)).toBe(true);
  });
});

describe('TableBubbleMenu', () => {
  it('offers table actions while the caret sits in a cell, without a range selection', async () => {
    const editor = createEditor();
    render(<TableBubbleMenu editor={editor} />);
    caretInCell(editor, 'Ada');

    const insertBelow = await screen.findByRole('button', {
      name: 'Insert row below',
    });
    expect(screen.getByRole('toolbar', { name: 'Table actions' })).toBeTruthy();

    fireEvent.click(insertBelow);
    expect(tableShape(editor)).toEqual({ rows: 3, columns: 2 });

    fireEvent.click(
      screen.getByRole('button', { name: 'Insert column right' })
    );
    expect(tableShape(editor)).toEqual({ rows: 3, columns: 3 });

    fireEvent.click(screen.getByRole('button', { name: 'Delete column' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete row' }));
    expect(tableShape(editor)).toEqual({ rows: 2, columns: 2 });
  });

  it('marks the header row toggle as on for a table with a header row', async () => {
    const editor = createEditor();
    render(<TableBubbleMenu editor={editor} />);
    caretInCell(editor, 'Lead');

    const headerRow = await screen.findByRole('button', { name: 'Header row' });
    expect(headerRow.getAttribute('aria-pressed')).toBe('true');
    expect(
      screen
        .getByRole('button', { name: 'Header column' })
        .getAttribute('aria-pressed')
    ).toBe('false');
  });

  it('stays hidden outside tables', async () => {
    const editor = createEditor();
    render(<TableBubbleMenu editor={editor} />);
    caretInCell(editor, 'after');

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Insert row below' })).toBe(
        null
      )
    );
  });
});

describe('TableContextMenu', () => {
  it('opens the table actions on right-click in a cell and deletes the table', async () => {
    const editor = createEditor();
    render(
      <TableContextMenu editor={editor} enabled>
        <div data-testid="host" />
      </TableContextMenu>
    );
    // The editor view mounts outside the trigger in this harness; move it in.
    screen.getByTestId('host').append(editor.view.dom);
    caretInCell(editor, 'Lead');
    // The editor takes focus one frame later. In an open menu that would count
    // as leaving it and close it before the click below.
    await waitFor(() => expect(editor.view.hasFocus()).toBe(true));

    const target = editor.view.dom.querySelector('td') as HTMLElement;
    fireEvent.pointerDown(target, { button: 2 });
    fireEvent.contextMenu(target);

    const remove = await screen.findByRole('menuitem', {
      name: 'Delete table',
    });
    fireEvent.click(remove);

    expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
  });

  it('keeps the editor content mounted when read-only toggles', () => {
    const editor = createEditor();
    const { rerender } = render(
      <TableContextMenu editor={editor} enabled>
        <div data-testid="host" />
      </TableContextMenu>
    );
    const host = screen.getByTestId('host');

    rerender(
      <TableContextMenu editor={editor} enabled={false}>
        <div data-testid="host" />
      </TableContextMenu>
    );
    expect(screen.getByTestId('host')).toBe(host);

    rerender(
      <TableContextMenu editor={editor} enabled>
        <div data-testid="host" />
      </TableContextMenu>
    );
    expect(screen.getByTestId('host')).toBe(host);
  });

  it('leaves the browser menu alone outside tables', () => {
    const editor = createEditor();
    render(
      <TableContextMenu editor={editor} enabled>
        <div data-testid="host" />
      </TableContextMenu>
    );
    screen.getByTestId('host').append(editor.view.dom);

    const paragraph = editor.view.dom.querySelector(
      ':scope > p'
    ) as HTMLElement;
    fireEvent.pointerDown(paragraph, { button: 2 });
    const event = fireEvent.contextMenu(paragraph);

    expect(event).toBe(true);
    expect(screen.queryByRole('menuitem')).toBe(null);
  });
});
