'use client';

import { CellSelection } from '@tiptap/pm/tables';
import { type Editor, useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@tuturuuu/ui/context-menu';
import { Fragment, type ReactNode, useCallback, useState } from 'react';
import {
  TABLE_ACTION_GROUPS,
  type TableAction,
  type TableActionId,
} from './table-actions';
import { ToolbarButton, ToolbarSeparator } from './toolbar-controls';
import { useToolbarLabel } from './toolbar-labels';

type TableActionState = Record<TableActionId, { can: boolean; on: boolean }>;

const ALL_ACTIONS = TABLE_ACTION_GROUPS.flat();

/** Which table actions apply to the selection, recomputed as it changes. */
function useTableActionState(editor: Editor) {
  return useEditorState({
    editor,
    selector: ({ editor: current }) => {
      if (!current?.isEditable || !current.isActive('table')) return null;
      const state = {} as TableActionState;
      for (const action of ALL_ACTIONS) {
        state[action.id] = {
          can: action.can(current),
          on: action.pressed?.(current) ?? false,
        };
      }
      return state;
    },
  });
}

/** The element of the table holding the selection, to anchor the menu on. */
function selectedTableElement(editor: Editor): HTMLElement | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name !== 'table') continue;
    const dom = editor.view.nodeDOM($from.before(depth));
    return dom instanceof HTMLElement ? dom : null;
  }
  return null;
}

/**
 * Row, column, cell and header actions for the table holding the cursor,
 * floating above that table.
 */
export function TableBubbleMenu({ editor }: { editor: Editor }) {
  const state = useTableActionState(editor);
  const tableMenuLabel = useToolbarLabel()('table-menu');
  const getReferencedVirtualElement = useCallback(() => {
    const element = selectedTableElement(editor);
    return element
      ? {
          getBoundingClientRect: () => element.getBoundingClientRect(),
          contextElement: element,
        }
      : null;
  }, [editor]);

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableMenu"
      className="z-40"
      options={{ placement: 'top', offset: 8, flip: true }}
      getReferencedVirtualElement={getReferencedVirtualElement}
      shouldShow={({ editor: current }) =>
        current.isEditable && current.isFocused && current.isActive('table')
      }
    >
      {state ? (
        <div
          role="toolbar"
          aria-label={tableMenuLabel}
          className="flex items-center gap-0.5 rounded-lg border border-border bg-background p-1 shadow-lg"
          data-testid="table-menu"
        >
          {TABLE_ACTION_GROUPS.map((group, index) => (
            <Fragment key={group[0]?.id}>
              {index > 0 ? <ToolbarSeparator /> : null}
              {group.map((action) => (
                <ToolbarButton
                  key={action.id}
                  id={action.id}
                  icon={action.icon}
                  pressed={state[action.id].on}
                  disabled={!state[action.id].can}
                  onClick={() => action.run(editor)}
                />
              ))}
            </Fragment>
          ))}
        </div>
      ) : null}
    </BubbleMenu>
  );
}

function TableContextMenuItem({
  action,
  editor,
  state,
}: {
  action: TableAction;
  editor: Editor;
  state: TableActionState[TableActionId];
}) {
  const labelFor = useToolbarLabel();
  if (action.pressed) {
    return (
      <ContextMenuCheckboxItem
        checked={state.on}
        disabled={!state.can}
        onSelect={() => action.run(editor)}
      >
        {labelFor(action.id)}
      </ContextMenuCheckboxItem>
    );
  }
  return (
    <ContextMenuItem
      variant={action.destructive ? 'destructive' : 'default'}
      disabled={!state.can}
      onSelect={() => action.run(editor)}
    >
      {action.icon}
      {labelFor(action.id)}
    </ContextMenuItem>
  );
}

/**
 * Moves the caret to the right-clicked cell so the menu acts on it. A
 * multi-cell selection is kept, so its cells can be merged.
 */
export function placeCaretForContextMenu(
  editor: Editor,
  left: number,
  top: number
) {
  if (editor.state.selection instanceof CellSelection) return;
  const hit = editor.view.posAtCoords({ left, top });
  if (hit) editor.commands.setTextSelection(hit.pos);
}

/**
 * Opens the table actions on right-click inside a table cell. Elsewhere the
 * browser's own menu stays, so spelling suggestions keep working.
 */
export function TableContextMenu({
  editor,
  enabled,
  children,
}: {
  editor: Editor | null;
  enabled: boolean;
  children: ReactNode;
}) {
  const [inCell, setInCell] = useState(false);
  const active = Boolean(editor) && enabled;

  // The same tree renders in every mode, so switching read-only never
  // remounts the editor content underneath.
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger
        asChild
        disabled={!active || !inCell}
        // Decided on pointerdown, which the browser fires before contextmenu.
        onPointerDownCapture={(event) => {
          if (!editor || !enabled) return;
          const target = event.target as HTMLElement | null;
          const cell =
            !!target?.closest('td, th') && editor.view.dom.contains(target);
          setInCell(cell);
          const secondary = event.button === 2 || event.ctrlKey;
          if (cell && secondary) {
            placeCaretForContextMenu(editor, event.clientX, event.clientY);
          }
        }}
      >
        <div className="contents">{children}</div>
      </ContextMenuTrigger>
      {editor && enabled ? <TableContextMenuContent editor={editor} /> : null}
    </ContextMenu>
  );
}

function TableContextMenuContent({ editor }: { editor: Editor }) {
  const state = useTableActionState(editor);
  if (!state) return null;
  return (
    <ContextMenuContent className="w-56" data-testid="table-context-menu">
      {TABLE_ACTION_GROUPS.map((group, index) => (
        <Fragment key={group[0]?.id}>
          {index > 0 ? <ContextMenuSeparator /> : null}
          {group.map((action) => (
            <TableContextMenuItem
              key={action.id}
              action={action}
              editor={editor}
              state={state[action.id]}
            />
          ))}
        </Fragment>
      ))}
    </ContextMenuContent>
  );
}
