// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES, NOW, renderDocsHome } from './docs-test-harness';

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  push: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: mocks.push }),
  usePathname: () => '/personal/documents',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@tuturuuu/internal-api/documents', () => ({
  listWorkspaceDocuments: vi.fn(() => new Promise(() => {})),
  deleteWorkspaceDocument: mocks.remove,
  updateWorkspaceDocument: mocks.update,
}));

vi.mock('@tuturuuu/internal-api', () => ({
  createWorkspaceDocument: mocks.create,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({ toast: mocks.toast }));

function openActions(title: string) {
  const trigger = screen.getByRole('button', { name: `Actions for ${title}` });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return screen.getByRole('menu');
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  for (const fn of [mocks.remove, mocks.update, mocks.create, mocks.push])
    fn.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('document actions', () => {
  it('opens a doc in a new tab from the menu', () => {
    renderDocsHome();
    const menu = openActions('QA weekly plan');
    const open = within(menu).getByRole('menuitem', {
      name: 'Open in new tab',
    });
    expect(open.getAttribute('href')).toBe('/personal/documents/plan');
    expect(open.getAttribute('target')).toBe('_blank');
  });

  it('renames in a dialog that starts from the stored name', async () => {
    mocks.update.mockResolvedValue({ message: 'success' });
    const { queryClient } = renderDocsHome();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    fireEvent.click(
      within(openActions('QA weekly plan')).getByRole('menuitem', {
        name: 'Rename',
      })
    );
    const dialog = screen.getByRole('dialog', { name: 'Rename document' });
    const field = within(dialog).getByLabelText('Name') as HTMLInputElement;
    expect(field.value).toBe('QA weekly plan');
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(save).toHaveProperty('disabled', true);

    fireEvent.change(field, { target: { value: '  QA weekly review ' } });
    fireEvent.click(save);

    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith('ws-qa', 'plan', {
        name: 'QA weekly review',
      })
    );
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith('Document renamed')
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['docs', 'ws-qa'] });
  });

  it('reports a failed rename and keeps the dialog open', async () => {
    mocks.update.mockRejectedValue(new Error('conflict'));
    renderDocsHome();
    fireEvent.click(
      within(openActions('QA weekly plan')).getByRole('menuitem', {
        name: 'Rename',
      })
    );
    const dialog = screen.getByRole('dialog', { name: 'Rename document' });
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'QA other name' },
    });
    fireEvent.submit(within(dialog).getByLabelText('Name'));
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        MESSAGES.en['docs-list'].rename_failed
      )
    );
    expect(
      screen.getByRole('dialog', { name: 'Rename document' })
    ).toBeTruthy();
  });

  it('deletes only after confirming in an alert dialog', async () => {
    mocks.remove.mockResolvedValue({ message: 'success' });
    renderDocsHome();
    fireEvent.click(
      within(openActions('QA weekly plan')).getByRole('menuitem', {
        name: 'Delete document',
      })
    );
    const confirm = screen.getByRole('alertdialog', {
      name: 'Delete this document?',
    });
    expect(
      within(confirm).getByText('"QA weekly plan" will be deleted permanently.')
    ).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();

    fireEvent.click(
      within(confirm).getByRole('button', { name: 'Delete document' })
    );
    await waitFor(() =>
      expect(mocks.remove).toHaveBeenCalledWith('ws-qa', 'plan')
    );
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith('Document deleted')
    );
  });

  it('cancels a delete without calling the API', () => {
    renderDocsHome();
    fireEvent.click(
      within(openActions('QA weekly plan')).getByRole('menuitem', {
        name: 'Delete document',
      })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('creates a doc from the header and opens it under the route workspace', async () => {
    mocks.create.mockResolvedValue({ id: 'new-doc', message: 'success' });
    renderDocsHome();
    fireEvent.click(screen.getByRole('button', { name: 'New document' }));
    const dialog = screen.getByRole('dialog', { name: 'Create document' });
    fireEvent.change(within(dialog).getByLabelText('Document name'), {
      target: { value: '  QA fresh doc ' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith('ws-qa', {
        name: 'QA fresh doc',
      })
    );
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/personal/documents/new-doc')
    );
  });
});
