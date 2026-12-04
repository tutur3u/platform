// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { MESSAGES, NOW, qaDoc, renderDocsHome } from './docs-test-harness';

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

function openActions(title: string | RegExp) {
  const name = typeof title === 'string' ? `Actions for ${title}` : title;
  const trigger = screen.getByRole('button', { name });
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
    expect(field.placeholder).toBe('Document name');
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

  it('starts the rename field empty when the title is a stand-in', () => {
    renderDocsHome({
      initial: {
        search: '',
        documents: [
          qaDoc('meet', { name: 'Untitled meeting', source: 'meeting' }),
        ],
        total: 1,
      },
    });
    fireEvent.click(
      within(openActions(/^Actions for Meeting · /)).getByRole('menuitem', {
        name: 'Rename',
      })
    );
    const dialog = screen.getByRole('dialog', { name: 'Rename document' });
    expect(
      (within(dialog).getByLabelText('Name') as HTMLInputElement).value
    ).toBe('');
  });

  it('points a rename blocked by a live session to the editor', async () => {
    mocks.update.mockRejectedValue(
      new InternalApiError('Reopen', 409, 'DOCS_ROOM_ACTIVE')
    );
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
        MESSAGES.en['docs-list'].rename_room_active,
        { action: { label: 'Open doc', onClick: expect.any(Function) } }
      )
    );
    mocks.toast.error.mock.lastCall?.[1]?.action.onClick();
    expect(mocks.push).toHaveBeenCalledWith('/personal/documents/plan');
  });

  it('points a delete blocked by a live session to the editor', async () => {
    mocks.remove.mockRejectedValue(
      new InternalApiError('Stop the room', 409, 'DOCS_ROOM_ACTIVE')
    );
    renderDocsHome();
    fireEvent.click(
      within(openActions('QA weekly plan')).getByRole('menuitem', {
        name: 'Delete document',
      })
    );
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Delete document',
      })
    );
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        MESSAGES.en['docs-list'].delete_room_active,
        { action: { label: 'Open doc', onClick: expect.any(Function) } }
      )
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
    mocks.toast.error.mock.lastCall?.[1]?.action.onClick();
    expect(mocks.push).toHaveBeenCalledWith('/personal/documents/plan');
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
