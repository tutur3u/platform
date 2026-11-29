// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  update: vi.fn(),
  join: vi.fn(),
  editor: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-whiteboard', () => ({
  listMeetWhiteboards: api.list,
  updateMeetWhiteboards: api.update,
  joinMeetWhiteboard: api.join,
}));
vi.mock('@tuturuuu/whiteboard/react', () => ({
  WhiteboardEditor: (props: Record<string, unknown>) => {
    api.editor(props);
    return <div data-testid="editor" />;
  },
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'dark' }) }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: vi.fn() } }));

const { BoardPanel } = await import('./board-panel');
const boardId = '33333333-4444-4555-8666-777777777777';
const secondBoardId = '44444444-5555-4666-8777-888888888888';

function mount(meetingName = 'Weekly Sync') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <BoardPanel meetingId="m" accountId="a" meetingName={meetingName} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

describe('BoardPanel', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset());
    api.update.mockResolvedValue({ boardId: secondBoardId });
    api.join.mockResolvedValue({
      endpoint: 'wss://rt.example.invalid/whiteboard',
      token: 't',
      role: 'edit',
      refreshSeconds: 60,
      board: { id: boardId, title: 'Plan' },
      user: { id: 'u', displayName: 'U' },
    });
  });
  afterEach(cleanup);

  it('auto-creates or reuses a whiteboard on open so managers land directly on the canvas', async () => {
    api.list
      .mockResolvedValueOnce({ canManage: true, links: [], available: [] })
      .mockResolvedValue({
        canManage: true,
        activeBoardId: boardId,
        links: [
          {
            boardId,
            title: 'Weekly Sync',
            role: 'edit',
            guestAccess: 'view',
          },
        ],
        available: [],
      });
    api.update.mockResolvedValue({ boardId, reused: false });
    mount();
    await screen.findByTestId('editor');
    expect(api.update).toHaveBeenCalledWith('m', {
      action: 'ensure',
      title: 'Weekly Sync',
    });
    expect(screen.queryByText('Boards in this meeting')).toBeNull();
  });

  it('lets a manager start a fresh board from the canvas header', async () => {
    api.list.mockResolvedValue({
      canManage: true,
      activeBoardId: boardId,
      links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
      available: [],
    });
    mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByRole('button', { name: 'New board' }));
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('m', {
        action: 'create',
        title: 'Weekly Sync 2',
        guestAccess: 'view',
      })
    );
  });

  it('tells a participant when nothing is shared', async () => {
    api.list.mockResolvedValue({ canManage: false, links: [], available: [] });
    mount();
    expect(
      await screen.findByText(
        'No whiteboard has been shared in this meeting yet.'
      )
    ).toBeTruthy();
    expect(screen.queryByLabelText('New whiteboard name')).toBeNull();
  });

  it('lets a manager open All boards to create, link, and unlink boards', async () => {
    api.list.mockResolvedValue({
      canManage: true,
      links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
      available: [{ id: 'x', title: 'Spare' }],
    });
    mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByLabelText('All boards'));
    await screen.findByText('Boards in this meeting');
    fireEvent.change(screen.getByLabelText('New whiteboard name'), {
      target: { value: 'Retro' },
    });
    fireEvent.click(screen.getByText('Create and link'));
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('m', {
        action: 'create',
        title: 'Retro',
        guestAccess: 'view',
      })
    );
    fireEvent.click(screen.getByLabelText('Remove from this meeting'));
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('m', {
        action: 'unlink',
        boardId,
      })
    );
  });

  it('tells a manager that draw access is view-only while drawing is held', async () => {
    const links = [
      { boardId, title: 'Plan', role: 'edit', guestAccess: 'draw' },
    ];
    api.list.mockResolvedValue({
      canManage: true,
      links,
      available: [],
      guestDraw: false,
    });
    mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByLabelText('All boards'));
    await screen.findByText('Plan');
    expect(
      (await screen.findAllByText('Can draw (view only for now)')).length
    ).toBeGreaterThan(0);
    cleanup();
    api.list.mockResolvedValue({
      canManage: true,
      links,
      available: [],
      guestDraw: true,
    });
    mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByLabelText('All boards'));
    await screen.findByText('Plan');
    expect((await screen.findAllByText('Can draw')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Can draw (view only for now)')).toBeNull();
  });

  it('opens a board directly as read-only for a view role and goes back to All boards', async () => {
    api.list.mockResolvedValue({
      canManage: false,
      links: [{ boardId, title: 'Plan', role: 'view' }],
      available: [],
    });
    api.join.mockResolvedValue({
      endpoint: 'wss://rt.example.invalid/whiteboard',
      token: 't',
      role: 'view',
      refreshSeconds: 60,
      board: { id: boardId, title: 'Plan' },
      user: { id: 'u', displayName: 'U' },
    });
    mount();
    await screen.findByTestId('editor');
    const props = api.editor.mock.calls.at(-1)![0] as Record<string, any>;
    expect(props.readOnly).toBe(true);
    expect(props.theme).toBe('dark');
    expect(props.collaboration.user).toEqual({ id: 'u', displayName: 'U' });
    expect(screen.getByText('View only')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('All boards'));
    expect(await screen.findByText('Open')).toBeTruthy();
  });

  it('explains a refused board instead of opening it', async () => {
    api.list.mockResolvedValue({
      canManage: false,
      links: [{ boardId, title: 'Plan', role: 'view' }],
      available: [],
    });
    api.join.mockRejectedValue(
      Object.assign(new Error('gone'), { status: 404 })
    );
    mount();
    expect(
      await screen.findByText(
        'This whiteboard is no longer available in this meeting.'
      )
    ).toBeTruthy();
  });
});
