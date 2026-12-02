// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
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

const c = messages.meet.collaboration;
/** Picks an option from a Radix select with the keyboard, as jsdom has no pointer. */
function choose(trigger: HTMLElement, option: string) {
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  fireEvent.keyDown(screen.getByRole('option', { name: option }), {
    key: 'Enter',
  });
}
const { BoardPanel } = await import('./board-panel');
const boardId = '33333333-4444-4555-8666-777777777777';
const secondBoardId = '44444444-5555-4666-8777-888888888888';
// Presence keys come from the Meet API with each listed board.
const firstKey = 'a'.repeat(32);
const secondKey = 'b'.repeat(32);
const claimFor = (id: string) => `signed-claim-for-${id}`;
function joinsWithClaims() {
  const base = api.join.getMockImplementation();
  api.join.mockImplementation(async (meeting: string, id: string) => ({
    ...(await base?.(meeting, id)),
    presenceClaim: claimFor(id),
  }));
}

function mount(
  meetingName = 'Weekly Sync',
  follow?: Parameters<typeof BoardPanel>[0]['follow']
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <BoardPanel
          meetingId="m"
          accountId="a"
          meetingName={meetingName}
          follow={follow}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return Object.assign(view, { client });
}

describe('BoardPanel', () => {
  beforeEach(() => {
    // Radix Select scrolls its open listbox to the chosen item; jsdom cannot.
    Element.prototype.scrollIntoView = vi.fn();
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

  it('lets a manager name a new board in a dialog from the canvas header', async () => {
    api.list.mockResolvedValue({
      canManage: true,
      activeBoardId: boardId,
      links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
      available: [],
    });
    mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByRole('button', { name: 'New board' }));
    const dialog = await screen.findByRole('dialog', { name: 'New board' });
    expect(api.update).not.toHaveBeenCalled();
    const name = within(dialog).getByLabelText('New whiteboard name');
    expect((name as HTMLInputElement).value).toBe('Weekly Sync 2');
    expect(name.getAttribute('placeholder')).toBe(
      messages.meet.collaboration.board_new_placeholder
    );
    const create = within(dialog).getByRole('button', { name: 'Create board' });
    fireEvent.change(name, { target: { value: '  ' } });
    expect(create.hasAttribute('disabled')).toBe(true);
    fireEvent.change(name, { target: { value: 'Retro' } });
    fireEvent.click(create);
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('m', {
        action: 'create',
        title: 'Retro',
        guestAccess: 'view',
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the dialog and what was typed when creating fails', async () => {
    api.list.mockResolvedValue({
      canManage: true,
      links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
      available: [],
    });
    api.update.mockRejectedValue(new Error('no'));
    mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByRole('button', { name: 'New board' }));
    fireEvent.change(await screen.findByLabelText('New whiteboard name'), {
      target: { value: 'Retro' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create board' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
    expect(
      (
        (await screen.findByLabelText(
          'New whiteboard name'
        )) as HTMLInputElement
      ).value
    ).toBe('Retro');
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
    api.update.mockResolvedValue({ boardId });
    mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByLabelText('All boards'));
    await screen.findByText('Boards in this meeting');
    // Creating is a button that opens a dialog, not a form in the list.
    expect(screen.queryByLabelText('New whiteboard name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New board' }));
    fireEvent.change(await screen.findByLabelText('New whiteboard name'), {
      target: { value: 'Retro' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create board' }));
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('m', {
        action: 'create',
        title: 'Retro',
        guestAccess: 'view',
      })
    );
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByLabelText('All boards'));
    fireEvent.click(await screen.findByLabelText('Remove from this meeting'));
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('m', {
        action: 'unlink',
        boardId,
      })
    );
  });

  it('links a workspace board from a dialog instead of a form in the list', async () => {
    api.list.mockResolvedValue({
      canManage: true,
      links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
      available: [{ id: secondBoardId, title: 'Spare' }],
    });
    api.update.mockImplementation(async () => {
      api.list.mockResolvedValue({
        canManage: true,
        links: [
          { boardId, title: 'Plan', role: 'edit', guestAccess: 'view' },
          {
            boardId: secondBoardId,
            title: 'Spare',
            role: 'edit',
            guestAccess: 'none',
          },
        ],
        available: [],
      });
      return { boardId: secondBoardId };
    });
    mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByLabelText('All boards'));
    await screen.findByText('Boards in this meeting');
    expect(screen.queryByLabelText('Workspace whiteboard')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Link existing' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Link a workspace board',
    });
    const link = within(dialog).getByRole('button', { name: 'Link' });
    expect(link.hasAttribute('disabled')).toBe(true);
    expect(within(dialog).getByText('Choose a whiteboard')).toBeTruthy();
    choose(
      within(dialog).getByRole('combobox', { name: c.board_pick }),
      'Spare'
    );
    choose(
      within(dialog).getByRole('combobox', { name: c.board_guests }),
      c.board_access_none
    );
    fireEvent.click(link);
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('m', {
        action: 'link',
        boardId: secondBoardId,
        guestAccess: 'none',
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(api.join).toHaveBeenCalledWith('m', secondBoardId)
    );
    await screen.findByTestId('editor');
    expect(screen.queryByText('Boards in this meeting')).toBeNull();
  });

  it('clears a chosen board that someone else links before this person does', async () => {
    const lists = {
      canManage: true,
      links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
      available: [{ id: secondBoardId, title: 'Spare' }],
    };
    api.list.mockResolvedValue(lists);
    const view = mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByLabelText('All boards'));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Link existing' })
    );
    const dialog = await screen.findByRole('dialog');
    choose(
      within(dialog).getByRole('combobox', { name: c.board_pick }),
      'Spare'
    );
    const link = within(dialog).getByRole('button', { name: 'Link' });
    expect(link.hasAttribute('disabled')).toBe(false);
    api.list.mockResolvedValue({
      ...lists,
      links: [
        ...lists.links,
        {
          boardId: secondBoardId,
          title: 'Spare',
          role: 'edit',
          guestAccess: 'none',
        },
      ],
      available: [{ id: 'other', title: 'Other' }],
    });
    await view.client.invalidateQueries();
    await waitFor(() => expect(link.hasAttribute('disabled')).toBe(true));
    fireEvent.click(link);
    expect(api.update).not.toHaveBeenCalled();
    // Someone unlinks it again; it is offered once more but stays unchosen.
    api.list.mockResolvedValue(lists);
    await view.client.invalidateQueries();
    fireEvent.keyDown(
      within(dialog).getByRole('combobox', { name: c.board_pick }),
      { key: 'ArrowDown' }
    );
    const spare = await screen.findByRole('option', { name: 'Spare' });
    expect(spare.getAttribute('aria-selected')).toBe('false');
    expect(link.hasAttribute('disabled')).toBe(true);
  });

  it.each([
    { from: 'the board list', list: true },
    { from: 'the canvas', list: false },
  ])(
    'returns focus to the New board button in $from after a dismissal',
    async ({ list }) => {
      api.list.mockResolvedValue({
        canManage: true,
        activeBoardId: boardId,
        links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
        available: [],
      });
      mount();
      await screen.findByTestId('editor');
      if (list) {
        fireEvent.click(screen.getByLabelText('All boards'));
        await screen.findByText('Boards in this meeting');
      }
      const opener = screen.getByRole('button', { name: 'New board' });
      // A pointer click leaves focus on the page, not on the button.
      fireEvent.click(opener);
      const dialog = await screen.findByRole('dialog', { name: 'New board' });
      fireEvent.click(
        within(dialog).getByRole('button', { name: c.board_cancel })
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(opener));
    }
  );

  it('returns focus to the list New board when the canvas behind the dialog closes', async () => {
    api.list.mockResolvedValue({
      canManage: true,
      activeBoardId: boardId,
      links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
      available: [],
    });
    const view = mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByRole('button', { name: 'New board' }));
    await screen.findByRole('dialog', { name: 'New board' });
    // The board is unlinked elsewhere and none replaces it, so the list shows.
    api.list.mockResolvedValue({ canManage: true, links: [], available: [] });
    api.update.mockRejectedValue(new Error('offline'));
    await view.client.invalidateQueries();
    await screen.findByText('Boards in this meeting');
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'New board' })
      )
    );
  });

  it('moves focus to New board when someone else links the last spare board', async () => {
    const lists = {
      canManage: true,
      links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
      available: [{ id: secondBoardId, title: 'Spare' }],
    };
    api.list.mockResolvedValue(lists);
    const view = mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByLabelText('All boards'));
    const opener = await screen.findByRole('button', { name: 'Link existing' });
    // A pointer click leaves focus on the page, not on the button.
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog');
    api.list.mockResolvedValue({ ...lists, available: [] });
    await view.client.invalidateQueries();
    await waitFor(() => expect(opener.isConnected).toBe(false));
    fireEvent.click(
      within(dialog).getByRole('button', { name: c.board_cancel })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'New board' })
      )
    );
  });

  it.each([
    { how: 'Escape', by: 'pointer' },
    { how: 'Cancel', by: 'pointer' },
    { how: 'Escape', by: 'keyboard' },
    { how: 'Cancel', by: 'keyboard' },
  ])(
    'returns focus to Link existing opened by $by and closed with $how',
    async ({ how, by }) => {
      api.list.mockResolvedValue({
        canManage: true,
        links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
        available: [{ id: secondBoardId, title: 'Spare' }],
      });
      mount();
      await screen.findByTestId('editor');
      fireEvent.click(screen.getByLabelText('All boards'));
      const opener = await screen.findByRole('button', {
        name: 'Link existing',
      });
      // A keyboard opens the focused button; a pointer leaves focus elsewhere.
      if (by === 'keyboard') opener.focus();
      fireEvent.click(opener);
      const dialog = await screen.findByRole('dialog');
      if (how === 'Escape') fireEvent.keyDown(dialog, { key: 'Escape' });
      else
        fireEvent.click(
          within(dialog).getByRole('button', { name: c.board_cancel })
        );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(opener));
    }
  );

  it('hides Link existing when the workspace has no other boards', async () => {
    api.list.mockResolvedValue({
      canManage: true,
      links: [{ boardId, title: 'Plan', role: 'edit', guestAccess: 'view' }],
      available: [],
    });
    mount();
    await screen.findByTestId('editor');
    fireEvent.click(screen.getByLabelText('All boards'));
    await screen.findByText('Boards in this meeting');
    expect(screen.queryByRole('button', { name: 'Link existing' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New board' })).toBeTruthy();
  });

  it('opens the board the room’s lead has open and tells the room which one it shows', async () => {
    const links = [
      { boardId, title: 'Plan', role: 'edit', presenceKey: firstKey },
      {
        boardId: secondBoardId,
        title: 'Retro',
        role: 'edit',
        presenceKey: secondKey,
      },
    ];
    api.list.mockResolvedValue({
      canManage: false,
      activeBoardId: boardId,
      links,
      available: [],
    });
    joinsWithClaims();
    const publish = vi.fn();
    const view = mount('Weekly Sync', {
      leadBoardKey: secondKey,
      connected: true,
      publish,
    });
    await screen.findByTestId('editor');
    expect(api.join).toHaveBeenCalledWith('m', secondBoardId);
    // The room hears the ticket's signed claim, never a board id or key.
    await waitFor(() =>
      expect(publish).toHaveBeenLastCalledWith(claimFor(secondBoardId))
    );
    fireEvent.click(screen.getByLabelText('All boards'));
    await screen.findByText('Retro');
    expect(publish).toHaveBeenLastCalledWith(null);
    view.unmount();
    expect(publish).toHaveBeenLastCalledWith(null);
  });

  it('keeps the room’s board when the lead’s board is not open to this person', async () => {
    api.list.mockResolvedValue({
      canManage: false,
      activeBoardId: boardId,
      links: [{ boardId, title: 'Plan', role: 'view', presenceKey: firstKey }],
      available: [],
    });
    mount('Weekly Sync', {
      leadBoardKey: secondKey,
      connected: false,
      publish: vi.fn(),
    });
    await screen.findByTestId('editor');
    expect(api.join).toHaveBeenCalledWith('m', boardId);
  });

  it('follows a key only when it matches exactly one listed board', async () => {
    api.list.mockResolvedValue({
      canManage: false,
      activeBoardId: boardId,
      links: [
        { boardId, title: 'Plan', role: 'edit', presenceKey: firstKey },
        {
          boardId: secondBoardId,
          title: 'Retro',
          role: 'edit',
          presenceKey: firstKey,
        },
      ],
      available: [],
    });
    mount('Weekly Sync', {
      leadBoardKey: firstKey,
      connected: false,
      publish: vi.fn(),
    });
    await screen.findByTestId('editor');
    // An ambiguous key is ignored; the room's own board opens.
    expect(api.join).toHaveBeenCalledWith('m', boardId);
    expect(api.join).not.toHaveBeenCalledWith('m', secondBoardId);
  });

  it('names a board to the room only after joining it', async () => {
    api.list.mockResolvedValue({
      canManage: false,
      activeBoardId: boardId,
      links: [{ boardId, title: 'Plan', role: 'edit' }],
      available: [],
    });
    api.join.mockRejectedValue(new Error('denied'));
    const publish = vi.fn();
    mount('Weekly Sync', { leadBoardKey: null, connected: true, publish });
    await waitFor(() => expect(api.join).toHaveBeenCalledWith('m', boardId));
    await screen.findByText(messages.meet.collaboration.board_retry);
    expect(publish.mock.calls.every(([claim]) => claim === null)).toBe(true);
  });

  it('keeps the open board when the room later points at another one', async () => {
    const links = [
      { boardId, title: 'Plan', role: 'edit' },
      { boardId: secondBoardId, title: 'Retro', role: 'edit' },
    ];
    api.list.mockResolvedValue({
      canManage: false,
      activeBoardId: boardId,
      links,
      available: [],
    });
    const view = mount();
    await screen.findByTestId('editor');
    api.list.mockResolvedValue({
      canManage: false,
      activeBoardId: secondBoardId,
      links,
      available: [],
    });
    await view.client.invalidateQueries();
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(api.join).not.toHaveBeenCalledWith('m', secondBoardId);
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
