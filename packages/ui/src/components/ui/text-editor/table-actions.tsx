import { type Editor, findParentNode } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Columns3,
  Grid2x2X,
  PanelLeft,
  PanelTop,
  Rows3,
  TableCellsMerge,
  TableCellsSplit,
} from '@tuturuuu/icons';
import type { ReactNode } from 'react';

export type TableActionId =
  | 'table-row-above'
  | 'table-row-below'
  | 'table-column-left'
  | 'table-column-right'
  | 'table-merge-cells'
  | 'table-split-cell'
  | 'table-header-row'
  | 'table-header-column'
  | 'table-delete-row'
  | 'table-delete-column'
  | 'table-delete';

export interface TableAction {
  id: TableActionId;
  icon: ReactNode;
  /** Runs the action; false when it does not apply to the selection. */
  run: (editor: Editor) => boolean;
  /** Whether the action applies to the current selection. */
  can: (editor: Editor) => boolean;
  /** For toggles: whether the setting is on for the current table. */
  pressed?: (editor: Editor) => boolean;
  destructive?: boolean;
}

type ChainCommand =
  | 'addRowBefore'
  | 'addRowAfter'
  | 'addColumnBefore'
  | 'addColumnAfter'
  | 'mergeCells'
  | 'splitCell'
  | 'toggleHeaderRow'
  | 'toggleHeaderColumn'
  | 'deleteRow'
  | 'deleteColumn'
  | 'deleteTable';

function command(name: ChainCommand) {
  return {
    run: (editor: Editor) => editor.chain().focus()[name]().run(),
    can: (editor: Editor) => editor.can()[name](),
  };
}

export function selectedTable(editor: Editor): ProseMirrorNode | null {
  const found = findParentNode((node) => node.type.name === 'table')(
    editor.state.selection
  );
  return found?.node ?? null;
}

function isHeaderCell(node: ProseMirrorNode | null | undefined) {
  return node?.type.name === 'tableHeader';
}

/** True when the first row of the selected table is a header row. */
export function hasHeaderRow(editor: Editor) {
  const firstRow = selectedTable(editor)?.firstChild;
  if (!firstRow || firstRow.childCount === 0) return false;
  let allHeaders = true;
  firstRow.forEach((cell) => {
    if (!isHeaderCell(cell)) allHeaders = false;
  });
  return allHeaders;
}

/**
 * True when the first column of the selected table is a header column. The
 * first row is skipped: a header row makes its first cell a header too. A
 * single-row table has a header column when its first cell alone is a header.
 */
export function hasHeaderColumn(editor: Editor) {
  const table = selectedTable(editor);
  if (!table || table.childCount === 0) return false;
  if (table.childCount === 1) {
    const row = table.firstChild;
    if (!row || !isHeaderCell(row.firstChild)) return false;
    let otherHeaders = 0;
    row.forEach((cell, _offset, index) => {
      if (index > 0 && isHeaderCell(cell)) otherHeaders += 1;
    });
    return otherHeaders < row.childCount - 1 || row.childCount === 1;
  }
  let allHeaders = true;
  table.forEach((row, _offset, index) => {
    if (index > 0 && !isHeaderCell(row.firstChild)) allHeaders = false;
  });
  return allHeaders;
}

export const TABLE_INSERT_ACTIONS: TableAction[] = [
  {
    id: 'table-row-above',
    icon: <BetweenHorizontalStart className="size-4" />,
    ...command('addRowBefore'),
  },
  {
    id: 'table-row-below',
    icon: <BetweenHorizontalEnd className="size-4" />,
    ...command('addRowAfter'),
  },
  {
    id: 'table-column-left',
    icon: <BetweenVerticalStart className="size-4" />,
    ...command('addColumnBefore'),
  },
  {
    id: 'table-column-right',
    icon: <BetweenVerticalEnd className="size-4" />,
    ...command('addColumnAfter'),
  },
];

export const TABLE_CELL_ACTIONS: TableAction[] = [
  {
    id: 'table-merge-cells',
    icon: <TableCellsMerge className="size-4" />,
    ...command('mergeCells'),
  },
  {
    id: 'table-split-cell',
    icon: <TableCellsSplit className="size-4" />,
    ...command('splitCell'),
  },
];

export const TABLE_HEADER_ACTIONS: TableAction[] = [
  {
    id: 'table-header-row',
    icon: <PanelTop className="size-4" />,
    ...command('toggleHeaderRow'),
    pressed: hasHeaderRow,
  },
  {
    id: 'table-header-column',
    icon: <PanelLeft className="size-4" />,
    ...command('toggleHeaderColumn'),
    pressed: hasHeaderColumn,
  },
];

export const TABLE_DELETE_ACTIONS: TableAction[] = [
  {
    id: 'table-delete-row',
    icon: <Rows3 className="size-4" />,
    ...command('deleteRow'),
    destructive: true,
  },
  {
    id: 'table-delete-column',
    icon: <Columns3 className="size-4" />,
    ...command('deleteColumn'),
    destructive: true,
  },
  {
    id: 'table-delete',
    icon: <Grid2x2X className="size-4" />,
    ...command('deleteTable'),
    destructive: true,
  },
];

export const TABLE_ACTION_GROUPS = [
  TABLE_INSERT_ACTIONS,
  TABLE_CELL_ACTIONS,
  TABLE_HEADER_ACTIONS,
  TABLE_DELETE_ACTIONS,
] as const;
