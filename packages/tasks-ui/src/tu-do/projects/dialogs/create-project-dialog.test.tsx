import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CreateProjectDialog } from './create-project-dialog';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const onOpenChange = vi.fn();
const onSubmit = vi.fn();

const dialog = (open: boolean, isCreating = false) => (
  <CreateProjectDialog
    isCreating={isCreating}
    onOpenChange={onOpenChange}
    onSubmit={onSubmit}
    open={open}
  />
);

function fill() {
  fireEvent.change(screen.getByLabelText('project_name'), {
    target: { value: ' Launch ' },
  });
  fireEvent.change(screen.getByLabelText('description_label'), {
    target: { value: 'Spring' },
  });
}

function expectText(name: string, description: string) {
  expect(screen.getByLabelText('project_name')).toHaveValue(name);
  expect(screen.getByLabelText('description_label')).toHaveValue(description);
}

describe('CreateProjectDialog', () => {
  it('keeps the text after submitting', () => {
    render(dialog(true));
    fill();

    fireEvent.click(screen.getByRole('button', { name: 'create_project' }));

    expect(onSubmit).toHaveBeenCalledWith({
      description: 'Spring',
      name: 'Launch',
    });
    expectText(' Launch ', 'Spring');
  });

  it('cannot be dismissed while saving', () => {
    onOpenChange.mockClear();
    const { rerender } = render(dialog(true));
    fill();
    rerender(dialog(true, true));

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    expect(onOpenChange).not.toHaveBeenCalled();
    expectText(' Launch ', 'Spring');

    rerender(dialog(true));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('is empty the next time it opens', () => {
    const { rerender } = render(dialog(true));
    fill();

    rerender(dialog(false));
    rerender(dialog(true));

    expectText('', '');
  });
});
