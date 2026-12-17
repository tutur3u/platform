// @vitest-environment jsdom
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type {
  MailThreadSummary,
  MailThreadsResponse,
} from '@tuturuuu/internal-api';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MailFolder } from './mail-folders';
import { setMailArchiveBehavior } from './mail-reading-preferences';
import { MAIL_UNDO_MS, saveHeldMailAction } from './mail-undo-window';
import { useMailThreadActions } from './use-mail-thread-actions';

const mocks = vi.hoisted(() => ({
  dismiss: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  bulkUpdateMailThreads: vi.fn(),
  updateMailThreadState: mocks.update,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    dismiss: mocks.dismiss,
    error: mocks.error,
    success: mocks.success,
  },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

beforeEach(() => {
  mocks.success.mockReturnValue('notice');
  mocks.update.mockResolvedValue({});
  setMailArchiveBehavior('next');
});
afterEach(() => {
  saveHeldMailAction();
  cleanup();
  vi.useRealTimers();
  onlineManager.setOnline(true);
  vi.clearAllMocks();
});

const rows = ['a', 'b', 'c'].map((id) => ({
  id,
  inboundCount: 1,
  unreadCount: id === 'b' ? 1 : 0,
})) as MailThreadSummary[];

function setup(folder: MailFolder = 'inbox', threads = rows) {
  const listKey = ['mail', 'ws', 'box', 'threads', folder, null, null, ''];
  const client = new QueryClient();
  client.setQueryData(listKey, {
    pageParams: [1],
    pages: [{ pagination: { total: 3 }, threads }],
  });
  const closeThread = vi.fn();
  const reopenThread = vi.fn();
  const invalidateMailbox = vi.fn(async () => {});
  const hook = renderHook(
    ({ folder, threadId }: { folder: MailFolder; threadId: string }) =>
      useMailThreadActions({
        activeMailboxId: 'box',
        closeThread,
        folder,
        invalidateMailbox,
        reopenThread,
        selectedThreads: new Set(),
        setSelectedThreads: vi.fn(),
        threadId,
        threads,
        workspaceId: 'ws',
      }),
    {
      initialProps: { folder, threadId: 'b' },
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    }
  );
  return {
    client,
    closeThread,
    hook,
    listKey,
    ids: () =>
      client
        .getQueryData<{ pages: MailThreadsResponse[] }>(listKey)
        ?.pages[0]?.threads.map((row) => row.id),
    invalidateMailbox,
    mutate: hook.result.current.mutateThread,
    reopenThread,
  };
}

const sent = () => mocks.update.mock.calls.map((call) => call[3].action);
const undo = () => mocks.success.mock.calls[0]?.[1].action.onClick();

it.each(['archive', 'trash'] as const)(
  '%s opens the next conversation, or the list when that is preferred',
  async (action) => {
    const next = setup();
    act(() => next.mutate(action));
    await waitFor(() => expect(next.reopenThread).toHaveBeenCalledWith('c'));
    cleanup();

    setMailArchiveBehavior('list');
    const list = setup();
    act(() => list.mutate(action));
    await waitFor(() => expect(list.closeThread).toHaveBeenCalledOnce());
    expect(list.reopenThread).not.toHaveBeenCalled();
  }
);

/** The Undo notice is up, so the action is held. */
const held = () => waitFor(() => expect(mocks.success).toHaveBeenCalled());

it.each([
  ['archive', 'inbox', 'conversation_archived'],
  ['archive', 'starred', 'conversation_archived'],
  ['trash', 'inbox', 'moved_to_trash'],
  ['trash', 'archive', 'moved_to_trash'],
  ['trash', 'starred', 'moved_to_trash'],
] as const)(
  'undoes %s from %s without writing',
  async (action, folder, message) => {
    const view = setup(folder);
    const before = view.client.getQueryData(view.listKey);
    act(() => view.mutate(action));
    await held();
    expect(mocks.success.mock.calls[0]?.[0]).toBe(message);
    expect(mocks.update).not.toHaveBeenCalled();

    await act(async () => undo());
    await waitFor(() => expect(view.invalidateMailbox).toHaveBeenCalledOnce());
    // Same place, read state and star as before; the server never heard of it.
    expect(view.client.getQueryData(view.listKey)).toEqual(before);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  }
);

it('saves the action once the Undo time is over', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const view = setup();
  act(() => view.mutate('archive'));
  await held();
  expect(view.ids()).toEqual(['a', 'c']);
  await act(() => vi.advanceTimersByTimeAsync(MAIL_UNDO_MS - 1000));
  expect(sent()).toEqual([]);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(sent()).toEqual(['archive']);
  expect(mocks.dismiss).toHaveBeenCalledOnce();
  undo();
  await act(() => vi.advanceTimersByTimeAsync(MAIL_UNDO_MS));
  expect(sent()).toEqual(['archive']);
  expect(view.ids()).toEqual(['a', 'c']);
});

/** An automatic read that never finishes; a closing page cannot wait for it. */
function startEndlessRead(client: QueryClient, kind: string) {
  void client
    .getMutationCache()
    .build(client, {
      mutationFn: () => new Promise(() => {}),
      mutationKey: ['mail', 'ws', 'box', 'actions', kind],
    })
    .execute({ threadId: 'b' } as never);
}

const closeTab = () => window.dispatchEvent(new Event('pagehide'));
const hideTab = () => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
};
it.each([
  ['closing', closeTab],
  ['hiding', hideTab],
])('saves the action when %s the tab', async (_name, leave) => {
  const view = setup();
  startEndlessRead(view.client, 'viewed-read');
  act(() => view.mutate('trash'));
  await held();
  await act(async () => leave());
  expect(sent()).toEqual(['trash']);
  vi.restoreAllMocks();
});

it('saves the action when the tab closes while an earlier read is still saving', async () => {
  const view = setup();
  startEndlessRead(view.client, 'folder-read');
  act(() => view.mutate('archive'));
  await held();
  await act(async () => saveHeldMailAction());
  expect(sent()).toEqual([]);
  await act(async () => closeTab());
  expect(sent()).toEqual(['archive']);
});

it('tells the server how long it waited, so a newer reply stays', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const view = setup();
  act(() => view.mutate('archive'));
  await held();
  await act(() => vi.advanceTimersByTimeAsync(MAIL_UNDO_MS));
  const { heldForMs } = mocks.update.mock.calls[0]![3];
  expect(heldForMs).toBeGreaterThanOrEqual(MAIL_UNDO_MS);
  expect(heldForMs).toBeLessThan(MAIL_UNDO_MS + 1000);
});

it('offers the Undo at once while offline', async () => {
  onlineManager.setOnline(false);
  const view = setup();
  act(() => view.mutate('archive'));
  await held();
  await act(async () => undo());
  expect(view.ids()).toEqual(['a', 'b', 'c']);
});

it.each([
  ['opening another folder', { folder: 'archive', threadId: 'b' }],
  ['opening the conversation again', { folder: 'inbox', threadId: 'b' }],
] as const)('saves the action on %s', async (_name, place) => {
  const view = setup();
  act(() => view.mutate('archive'));
  await held();
  view.hook.rerender({ folder: 'inbox', threadId: 'c' });
  expect(sent()).toEqual([]);
  view.hook.rerender(place);
  await waitFor(() => expect(sent()).toEqual(['archive']));
});

it('saves the action when Mail closes', async () => {
  const view = setup();
  act(() => view.mutate('archive'));
  await held();
  view.hook.unmount();
  await waitFor(() => expect(sent()).toEqual(['archive']));
});

it('saves the held action before the next one is held', async () => {
  const view = setup();
  act(() => view.mutate('archive'));
  await held();
  act(() => view.mutate('trash', 'c'));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(sent()).toEqual(['archive']));
  await act(async () => mocks.success.mock.calls[1]?.[1].action.onClick());
  expect(view.ids()).toEqual(['a', 'c']);
});

it('puts the row back when saving fails', async () => {
  const view = setup();
  mocks.update.mockRejectedValueOnce(new Error('offline'));
  act(() => view.mutate('archive'));
  await held();
  await act(async () => saveHeldMailAction());
  await waitFor(() =>
    expect(mocks.error).toHaveBeenCalledWith('update_failed')
  );
  expect(view.ids()).toEqual(['a', 'b', 'c']);
});

it('keeps the list controls available while an Undo is offered', async () => {
  const view = setup();
  act(() => view.mutate('archive'));
  await held();
  await waitFor(() =>
    expect(view.hook.result.current.actionsPending).toBe(false)
  );
  expect(view.hook.result.current.syncState).toBe('idle');
});

it.each([
  ['archive', 'archive'],
  ['archive', 'trash'],
  ['trash', 'trash'],
] as const)('ignores %s in %s', async (action, folder) => {
  const view = setup(folder);
  act(() => view.mutate(action));
  await act(async () => {});
  expect(mocks.success).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(view.reopenThread).not.toHaveBeenCalled();
});

it('offers no undo for changes that keep the conversation in place', async () => {
  const view = setup();
  act(() => view.mutate('star'));
  await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
  expect(mocks.success).not.toHaveBeenCalled();
});
