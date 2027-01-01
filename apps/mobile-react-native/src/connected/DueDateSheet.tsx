import React from 'react';
import { getMessages } from '../l10n';
import { Sheet } from '../ui';
import { DayPicker, type DayPickerProps } from './DayPicker';

export interface DueDateSheetProps extends DayPickerProps {
  readonly title?: string;
  readonly onClose: () => void;
}

/** Rendered only while it is open. */
export function DueDateSheet({ title, onClose, ...picker }: DueDateSheetProps) {
  const m = getMessages(picker.locale);
  return (
    <Sheet
      testID="due-date-sheet"
      visible
      title={title ?? m.taskBoardDetailSetDueDate}
      closeLabel={m.commonClose}
      onClose={onClose}
    >
      <DayPicker {...picker} />
    </Sheet>
  );
}
