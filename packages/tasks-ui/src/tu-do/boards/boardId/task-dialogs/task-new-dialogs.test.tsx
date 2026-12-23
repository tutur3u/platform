/**
 * @vitest-environment jsdom
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TaskNewLabelDialog } from './TaskNewLabelDialog';
import { TaskNewProjectDialog } from './TaskNewProjectDialog';

vi.mock('@tuturuuu/ui/color-picker', () => ({ ColorPicker: () => null }));
vi.mock('@tuturuuu/ui/hooks/use-dom-resolved-theme', () => ({
  useDomResolvedTheme: () => 'light',
}));

const composing = [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
];

function expectEnterAfterComposition(onConfirm: () => void) {
  const field = screen.getByRole('textbox');
  for (const event of composing) fireEvent.keyDown(field, event);
  expect(onConfirm).not.toHaveBeenCalled();

  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onConfirm).toHaveBeenCalledTimes(1);
}

describe('Enter in the new label and project dialogs', () => {
  it('creates the label only once the name is composed', () => {
    const onConfirm = vi.fn();
    render(
      <TaskNewLabelDialog
        creatingLabel={false}
        newLabelColor="#3b82f6"
        newLabelName="Lỗi"
        onColorChange={vi.fn()}
        onConfirm={onConfirm}
        onNameChange={vi.fn()}
        onOpenChange={vi.fn()}
        open
      />
    );
    expectEnterAfterComposition(onConfirm);
  });

  it('creates the project only once the name is composed', () => {
    const onConfirm = vi.fn();
    render(
      <TaskNewProjectDialog
        creatingProject={false}
        newProjectName="Dự án"
        onConfirm={onConfirm}
        onNameChange={vi.fn()}
        onOpenChange={vi.fn()}
        open
      />
    );
    expectEnterAfterComposition(onConfirm);
  });
});
