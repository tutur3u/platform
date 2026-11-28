'use client';

import type { SheetEditMove } from './sheet-reference';

export interface SheetCellEditorProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onCommit: (move: SheetEditMove) => void;
  readonly onCancel: () => void;
  /** Returns focus to the grid after Enter, Tab or Escape. */
  readonly onDone: () => void;
  readonly label: string;
}

/**
 * In-cell text editor drawn over the active cell. Enter and Shift+Enter move
 * down or up, Tab and Shift+Tab move right or left, Escape discards, and
 * leaving the field keeps the draft.
 */
export function SheetCellEditor({
  value,
  onChange,
  onCommit,
  onCancel,
  onDone,
  label,
}: SheetCellEditorProps) {
  return (
    <input
      // The editor opens in response to a key or double click on the grid.
      autoFocus
      aria-label={label}
      value={value}
      spellCheck={false}
      autoComplete="off"
      className="size-full bg-background px-1.5 font-mono text-foreground text-xs outline-none"
      onFocus={(event) => {
        const end = event.currentTarget.value.length;
        event.currentTarget.setSelectionRange(end, end);
      }}
      onChange={(event) => onChange(event.currentTarget.value)}
      onBlur={() => onCommit('none')}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          const forward = !event.shiftKey;
          if (event.key === 'Enter') onCommit(forward ? 'down' : 'up');
          else onCommit(forward ? 'right' : 'left');
          onDone();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
          onDone();
        }
      }}
    />
  );
}
