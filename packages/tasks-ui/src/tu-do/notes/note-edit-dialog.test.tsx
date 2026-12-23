/**
 * @vitest-environment jsdom
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NoteEditDialog } from './note-edit-dialog';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../../text-editor/task-rich-text-editor', () => ({
  TaskRichTextEditor: () => (
    <div className="ProseMirror" data-testid="editor" tabIndex={-1} />
  ),
}));

const composing = [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
];

it('moves to the text on Enter only once the title is composed', () => {
  render(
    <NoteEditDialog
      content={null}
      isOpen
      onContentChange={vi.fn()}
      onOpenChange={vi.fn()}
      onTitleChange={vi.fn()}
      title="Ghi chú"
    />
  );
  const field = screen.getByPlaceholderText(
    'edit_dialog.note_title_placeholder'
  );
  field.focus();
  for (const event of composing) {
    expect(fireEvent.keyDown(field, event)).toBe(true);
  }
  expect(field).toHaveFocus();

  fireEvent.keyDown(field, { key: 'Enter' });
  expect(screen.getByTestId('editor')).toHaveFocus();
});
