'use client';

import { SquareFunction } from '@tuturuuu/icons';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useId } from 'react';
import { SheetNameBox } from './sheet-name-box';
import type { SheetFormulaBarLabels } from './types';

export interface SheetFormulaBarProps {
  /** Active reference shown in the name box. */
  readonly reference: string;
  readonly onNavigate: (reference: string) => boolean;
  /** Raw input of the active cell, such as `=SUM(A1:A4)`. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Enter applies the edit; Shift+Enter applies it and moves up. */
  readonly onCommit: (direction: 'down' | 'up') => void;
  /** Escape discards the edit. */
  readonly onCancel: () => void;
  /** Returns focus to the grid after a jump, commit or cancel. */
  readonly onDone?: () => void;
  readonly readOnly?: boolean;
  readonly labels: SheetFormulaBarLabels;
  readonly className?: string;
}

/** Name box and formula input above the grid. Fully controlled. */
export function SheetFormulaBar({
  reference,
  onNavigate,
  value,
  onChange,
  onCommit,
  onCancel,
  onDone,
  readOnly = false,
  labels,
  className,
}: SheetFormulaBarProps) {
  const formulaId = useId();

  return (
    <div
      className={cn(
        'flex items-center gap-2 border-border border-b bg-background px-2 py-1.5',
        className
      )}
    >
      <SheetNameBox
        value={reference}
        onNavigate={onNavigate}
        onDone={onDone}
        label={labels.nameBox}
        placeholder={labels.nameBoxPlaceholder}
        invalidMessage={labels.invalidReference}
      />
      <div aria-hidden className="h-5 w-px shrink-0 bg-border" />
      <label htmlFor={formulaId} className="shrink-0 text-muted-foreground">
        <SquareFunction className="size-4" aria-hidden />
        <span className="sr-only">{labels.formula}</span>
      </label>
      <Input
        id={formulaId}
        value={value}
        readOnly={readOnly}
        placeholder={labels.formulaPlaceholder}
        spellCheck={false}
        autoComplete="off"
        className="h-8 min-w-0 flex-1 font-mono text-xs"
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            onCommit(event.shiftKey ? 'up' : 'down');
            onDone?.();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
            onDone?.();
          }
        }}
      />
    </div>
  );
}
