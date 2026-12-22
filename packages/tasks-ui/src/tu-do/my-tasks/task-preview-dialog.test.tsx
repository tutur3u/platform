import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type JournalTaskResponse,
  TaskPreviewDialog,
} from './task-preview-dialog';

const state = vi.hoisted(() => ({ locale: 'en' }));

vi.mock('next-intl', () => ({
  useLocale: () => state.locale,
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/ui/date-time-picker', () => ({
  DateTimePicker: () => null,
}));

const result: JournalTaskResponse = {
  tasks: [
    {
      id: 'task-1',
      name: 'First name',
      description: null,
      priority: null,
      dueDate: '2026-12-05T12:00:00',
    },
  ],
};
const nothing: never[] = [];

function renderDialog() {
  const onConfirmReview = vi.fn();
  render(
    <TaskPreviewDialog
      aiGenerateDescriptions={false}
      aiGenerateLabels={false}
      aiGeneratePriority={false}
      boardConfig={null}
      clientTimezone="UTC"
      currentPreviewIndex={0}
      lastResult={result}
      onConfirmReview={onConfirmReview}
      onOpenChange={vi.fn()}
      open
      pendingTaskTitle=""
      previewEntry="entry"
      selectedLabelIds={nothing}
      setCurrentPreviewIndex={vi.fn()}
      setSelectedLabelIds={vi.fn()}
      workspaceLabels={nothing}
      workspaceProjects={nothing}
    />
  );
  return { onConfirmReview };
}

function editTitle() {
  // The first match opens the row, the second one is the title inside it.
  fireEvent.click(screen.getByText('First name'));
  fireEvent.click(screen.getAllByText('First name')[1]!);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Second name' } });
  return input;
}

describe('TaskPreviewDialog', () => {
  beforeEach(() => {
    state.locale = 'en';
  });

  it.each([
    ['en', 'Dec 5'],
    ['vi', '5 thg 12'],
  ])('shows the due date in %s', (locale, label) => {
    state.locale = locale;
    renderDialog();

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it.each([
    ['a composing key', { isComposing: true }],
    ['key code 229', { keyCode: 229 }],
  ])('keeps the title open on Enter with %s', (_name, init) => {
    renderDialog();
    const input = editTitle();

    expect(fireEvent.keyDown(input, { key: 'Enter', ...init })).toBe(true);

    expect(screen.getByRole('textbox')).toHaveValue('Second name');
  });

  it.each([{}, { ctrlKey: true }, { metaKey: true }])(
    'saves the title on Enter with %o',
    (modifier) => {
      const { onConfirmReview } = renderDialog();
      const input = editTitle();

      fireEvent.keyDown(input, { key: 'Enter', keyCode: 13, ...modifier });

      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(screen.getAllByText('Second name')).toHaveLength(2);
      expect(onConfirmReview).not.toHaveBeenCalled();
    }
  );
});
