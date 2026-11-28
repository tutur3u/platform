'use client';

import { Check, Loader2, Save, TriangleAlert } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import type { SheetsSaveLabels, SheetsSaveState } from './workbook-types';

export interface SheetsSaveButtonProps {
  readonly state: SheetsSaveState;
  readonly onSave: () => void;
  readonly labels: SheetsSaveLabels;
}

/** One control that both triggers a save and reports its outcome. */
export function SheetsSaveButton({
  state,
  onSave,
  labels,
}: SheetsSaveButtonProps) {
  const { status } = state;
  const label =
    status === 'saving'
      ? labels.saving
      : status === 'saved'
        ? labels.saved
        : status === 'error'
          ? labels.failed
          : labels.save;
  const Icon =
    status === 'saving'
      ? Loader2
      : status === 'saved'
        ? Check
        : status === 'error'
          ? TriangleAlert
          : Save;

  return (
    <Button
      type="button"
      variant={status === 'error' ? 'destructive' : 'ghost'}
      size="sm"
      disabled={status !== 'dirty' && status !== 'error'}
      aria-live="polite"
      onClick={onSave}
    >
      <Icon
        className={status === 'saving' ? 'size-4 animate-spin' : 'size-4'}
        aria-hidden
      />
      {label}
    </Button>
  );
}
