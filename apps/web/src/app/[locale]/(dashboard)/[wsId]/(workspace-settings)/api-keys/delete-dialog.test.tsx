// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DeleteDialog from './delete-dialog';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: mocks.toast }));
vi.mock('@tuturuuu/icons', () => ({
  AlertTriangle: () => null,
  Trash2: () => null,
}));
vi.mock('@tuturuuu/ui/button', () => ({
  Button: ({
    children,
    disabled,
    onClick,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
}));
vi.mock('@tuturuuu/ui/dialog', () => {
  const Pass = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

const fetchMock = vi.fn();
const onOpenChange = vi.fn();

const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const pending = () =>
  respond(202, { message: 'pending', revoked: true, deleted: false });

function renderDialog() {
  render(
    <DeleteDialog
      apiKey={{ id: 'key-1', ws_id: 'ws-1', name: 'server key' } as never}
      open
      onOpenChange={onOpenChange}
    />
  );
}

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

describe('API key delete dialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('reports success and closes on 200', async () => {
    fetchMock.mockResolvedValue(respond(200, { message: 'success' }));
    renderDialog();
    click('delete_key');

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.toast.success).toHaveBeenCalledWith('delete_success');
  });

  it('stays open with a retry on 202, then reports success once removed', async () => {
    fetchMock
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(respond(200, { message: 'success' }));
    renderDialog();
    click('delete_key');

    expect(
      await screen.findByText('delete_pending_description')
    ).toBeInTheDocument();
    expect(mocks.toast.warning).toHaveBeenCalledWith('delete_pending_title');
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'retry_removal' })
      ).toBeEnabled()
    );
    click('retry_removal');

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mocks.toast.success).toHaveBeenCalledWith('delete_success');
  });

  it("treats the delete handler's absence answer on retry as removed", async () => {
    fetchMock.mockResolvedValueOnce(pending()).mockResolvedValueOnce(
      respond(404, {
        message: 'API key not found',
        code: 'WORKSPACE_API_KEY_NOT_FOUND',
      })
    );
    renderDialog();
    click('delete_key');

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'retry_removal' })
      ).toBeEnabled()
    );
    click('retry_removal');

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a JSON body without the code',
      () => respond(404, { error: 'Not found' }),
    ],
    ['a plain text body', () => new Response('Not Found', { status: 404 })],
  ])(
    'keeps the pending state on a 404 that is not from the delete handler: %s',
    async (_label, unrelated) => {
      fetchMock
        .mockResolvedValueOnce(pending())
        .mockResolvedValueOnce(unrelated());
      renderDialog();
      click('delete_key');

      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'retry_removal' })
        ).toBeEnabled()
      );
      click('retry_removal');

      await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
      expect(mocks.toast.success).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(
        screen.getByText('delete_pending_description')
      ).toBeInTheDocument();
    }
  );
});
