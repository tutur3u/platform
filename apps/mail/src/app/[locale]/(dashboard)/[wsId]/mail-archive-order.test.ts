import type { MailThreadSummary } from '@tuturuuu/internal-api';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  selected: { current: 'a' as string | null },
  mutations: [] as Array<{
    options: { mutationKey: string[]; [key: string]: any };
    mutate: ReturnType<typeof vi.fn>;
  }>,
  reopen: vi.fn(),
  client: {
    isMutating: vi.fn().mockReturnValue(1),
    cancelQueries: vi.fn().mockResolvedValue(undefined),
    getQueriesData: vi.fn().mockReturnValue([]),
    getQueryData: vi.fn(),
    setQueryData: vi.fn(),
  },
}));
// These cover the request itself; mail-thread-undo.test.ts covers the wait.
vi.mock('./mail-undo-window', async (original) => ({
  ...(await original<typeof import('./mail-undo-window')>()),
  holdMailAction: async () => ({ outcome: 'save' }),
}));
vi.mock('@tanstack/react-query', () => ({
  useMutationState: () => [],
  useQueryClient: () => mocks.client,
  useMutation: (options: { mutationKey: string[]; [key: string]: any }) => {
    const mutation = { options, mutate: vi.fn() };
    mocks.mutations.push(mutation);
    return mutation;
  },
}));
vi.mock('react', () => ({
  useEffect: () => {},
  useRef: (value: unknown) =>
    value instanceof Set || value instanceof Map
      ? { current: value }
      : mocks.selected,
  useState: () => ['idle', vi.fn()],
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

import { useMailThreadActions } from './use-mail-thread-actions';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mutations.length = 0;
  mocks.selected.current = 'a';
  useMailThreadActions({
    activeMailboxId: 'mailbox',
    closeThread: vi.fn(),
    folder: 'inbox',
    invalidateMailbox: vi.fn().mockResolvedValue(undefined),
    reopenThread: mocks.reopen,
    selectedThreads: new Set(['a']),
    setSelectedThreads: vi.fn(),
    threadId: 'a',
    threads: [
      { id: 'a', unreadCount: 0 },
      { id: 'b', unreadCount: 1 },
    ] as MailThreadSummary[],
    workspaceId: 'ws',
  });
});

describe('archive and auto-read ordering', () => {
  it.each(['state', 'bulk'])(
    'keeps %s pending until mailbox invalidation completes',
    async (key) => {
      const mutation = mocks.mutations.find(
        (entry) => entry.options.mutationKey.at(-1) === key
      )!;
      const settled = mutation.options.onSettled(undefined, undefined, {
        targetThreadId: 'a',
        threadIds: ['a'],
      });
      expect(settled).toBeInstanceOf(Promise);
      await settled;
    }
  );
  it.each([false, true])(
    'leaves read tracking to the loaded reader instead of nesting mutations (bulk=%s)',
    async (bulk) => {
      const archive = mocks.mutations.find(
        (entry) =>
          entry.options.mutationKey.at(-1) === (bulk ? 'bulk' : 'state')
      )!;
      const variables = bulk
        ? { action: 'archive', threadIds: ['a'] }
        : { action: 'archive', targetThreadId: 'a' };
      const context = await archive.options.onMutate!(variables);
      expect(mocks.reopen).toHaveBeenCalledWith('b');
      expect(
        mocks.mutations.every((entry) => !entry.mutate.mock.calls.length)
      ).toBe(true);
      // A fast response can arrive before navigation renders.
      expect(mocks.selected.current).toBe('a');
      archive.options.onSuccess!({}, variables, context);
      expect(
        mocks.mutations.every((entry) => !entry.mutate.mock.calls.length)
      ).toBe(true);
    }
  );
  it('restores a failed archive without starting another optimistic read mutation', async () => {
    const archive = mocks.mutations.find(
      (entry) => entry.options.mutationKey.at(-1) === 'state'
    )!;
    const variables = { action: 'archive', targetThreadId: 'a' };
    const context = await archive.options.onMutate!(variables);
    mocks.selected.current = 'b';
    archive.options.onError!(new Error('failed'), variables, context);
    expect(mocks.reopen).toHaveBeenLastCalledWith('a');
    expect(
      mocks.mutations.every((entry) => !entry.mutate.mock.calls.length)
    ).toBe(true);
  });
});
