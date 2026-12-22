import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { toast } from '@tuturuuu/ui/sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBulkCreateResourceDialogs } from './bulk-create-resource-dialogs';

const api = vi.hoisted(() => ({
  createWorkspaceLabel: vi.fn(),
  createWorkspaceTaskProject: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/tasks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@tuturuuu/ui/color-picker', () => ({ ColorPicker: () => null }));

const cases = [
  {
    kind: 'label',
    create: api.createWorkspaceLabel,
    submit: 'create_label',
    failed: 'failed_create_label',
    queryKey: ['workspace_task_labels', 'ws-1'],
    created: {
      id: 'new',
      name: 'Urgent',
      color: '#ef4444',
      created_at: '2026-12-23T00:00:00.000Z',
      ws_id: 'ws-1',
    },
    payload: { name: 'Urgent', color: expect.any(String) },
  },
  {
    kind: 'project',
    create: api.createWorkspaceTaskProject,
    submit: 'create_project',
    failed: 'failed_create_project',
    queryKey: ['task_projects', 'ws-1'],
    created: { id: 'new', name: 'Urgent', status: 'active' },
    payload: { name: 'Urgent' },
  },
] as const;

describe.each(cases)('bulk create $kind', (item) => {
  const { create, created, failed, kind, payload, queryKey, submit } = item;
  const existing = { id: 'old', name: 'Old' };
  const apply = vi.fn();
  let queryClient: QueryClient;

  function Harness() {
    const { dialogs, openLabelDialog, openProjectDialog } =
      useBulkCreateResourceDialogs({
        workspaceId: 'ws-1',
        bulkAddLabel: apply,
        bulkAddProject: apply,
      });
    return (
      <>
        <button
          type="button"
          onClick={kind === 'label' ? openLabelDialog : openProjectDialog}
        >
          open
        </button>
        {dialogs}
      </>
    );
  }

  function openAndType() {
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByText('open'));
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: ' Urgent ' },
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    apply.mockResolvedValue(undefined);
    queryClient = new QueryClient();
    queryClient.setQueryData(queryKey, [existing]);
  });

  it('creates it, lists it and applies it with its real details', async () => {
    create.mockResolvedValue(created);
    openAndType();
    fireEvent.click(screen.getByRole('button', { name: submit }));

    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith('ws-1', payload, expect.anything());
    expect(apply).toHaveBeenCalledWith('new', created);
    expect(queryClient.getQueryData(queryKey)).toEqual([created, existing]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('creates only one on a double click and stays open meanwhile', async () => {
    let finish: (value: unknown) => void = () => {};
    create.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    openAndType();
    const button = screen.getByRole('button', { name: submit });
    act(() => {
      button.click();
      button.click();
    });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await act(async () => finish(created));
    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog and the name when the creation fails', async () => {
    create.mockRejectedValue(new Error('offline'));
    openAndType();
    fireEvent.click(screen.getByRole('button', { name: submit }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(failed));
    expect(screen.getByRole('textbox')).toHaveValue(' Urgent ');
    expect(apply).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(queryKey)).toEqual([existing]);
    // The button works again.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: submit })).toBeEnabled()
    );
  });

  it('keeps the new item listed when applying it fails', async () => {
    create.mockResolvedValue(created);
    apply.mockRejectedValue(new Error('refused'));
    openAndType();
    fireEvent.click(screen.getByRole('button', { name: submit }));

    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(queryClient.getQueryData(queryKey)).toEqual([created, existing]);
    // useBulkOperations shows the error itself.
    expect(toast.error).not.toHaveBeenCalled();
  });
});
