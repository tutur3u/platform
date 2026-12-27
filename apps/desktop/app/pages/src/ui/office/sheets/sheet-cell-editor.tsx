import { type Ref, useLayoutEffect, useRef } from 'react';
import type { SheetEditMove } from './sheet-reference';

export interface SheetCellEditorProps {
  readonly ref: Ref<HTMLInputElement>;
  /** Closed, it is empty and can't be seen, and waits for the first letter. */
  readonly isOpen: boolean;
  readonly value: string;
  /** The first letter, or all that an input method has written so far. */
  readonly onStart: (value: string) => void;
  readonly onChange: (value: string) => void;
  readonly onCommit: (move: SheetEditMove) => void;
  readonly onCancel: () => void;
  /** Returns focus to the grid after Enter, Tab or Escape. */
  readonly onDone: () => void;
  readonly label: string;
  /** Name of the field while it waits: the sheet that the keys move in. */
  readonly closedLabel: string;
  /** The grid and its active cell, told to a screen reader while it waits. */
  readonly gridId?: string;
  readonly activeId?: string;
}

/**
 * The text field over the active cell. It has the focus of the grid also before
 * anything is typed: an input method, such as Telex for Vietnamese, has to get
 * the first letter too, or it can't turn "dd" into "đ". So it must stay the same
 * element when an edit starts.
 *
 * Enter and Shift+Enter move down or up, Tab and Shift+Tab move right or left,
 * Escape discards, and leaving the field keeps the draft.
 */
export function SheetCellEditor({
  ref,
  isOpen,
  value,
  onStart,
  onChange,
  onCommit,
  onCancel,
  onDone,
  label,
  closedLabel,
  gridId,
  activeId,
}: SheetCellEditorProps) {
  const own = useRef<HTMLInputElement>(null);
  const wasTyped = useRef(false);

  useLayoutEffect(() => {
    const field = own.current;
    // Moving the caret would end a letter that is still being composed.
    if (isOpen && field && !wasTyped.current) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(field.value.length, field.value.length);
    }
    wasTyped.current = false;
  }, [isOpen]);

  return (
    <input
      ref={(field) => {
        own.current = field;
        if (typeof ref === 'function') ref(field);
        else if (ref) ref.current = field;
      }}
      aria-label={isOpen ? label : closedLabel}
      aria-controls={isOpen ? undefined : gridId}
      aria-activedescendant={isOpen ? undefined : activeId}
      // Not `data-waiting`: with that mark, the app takes the whole page for unfinished.
      data-idle={isOpen ? undefined : ''}
      value={isOpen ? value : ''}
      spellCheck={false}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      className="pointer-events-auto block size-full bg-background px-1.5 font-mono text-foreground text-xs outline-none data-idle:pointer-events-none data-idle:opacity-0"
      onChange={(event) => {
        const next = event.currentTarget.value;
        if (isOpen) onChange(next);
        else if (next) {
          wasTyped.current = true;
          onStart(next);
        }
      }}
      onPaste={(event) => {
        // A field has one line: copied rows would run together into one number.
        if (!isOpen) event.preventDefault();
      }}
      onBlur={() => {
        if (isOpen) onCommit('none');
      }}
      onKeyDown={(event) => {
        // While it waits, the keys belong to the grid; a letter under way owns its own.
        if (!isOpen || event.nativeEvent.isComposing) return;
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
