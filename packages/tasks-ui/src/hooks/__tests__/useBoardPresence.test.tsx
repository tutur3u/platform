/**
 * @vitest-environment jsdom
 */

import { act, renderHook } from '@testing-library/react';
import { createRealtimeClient } from '@tuturuuu/internal-api/realtime';
import { getCurrentUserProfile } from '@tuturuuu/internal-api/users';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBoardPresence } from '../useBoardPresence';

type PresenceListener = () => void;

type MockChannel = {
  on: ReturnType<typeof vi.fn>;
  presenceState: ReturnType<typeof vi.fn>;
  subscribe: ReturnType<typeof vi.fn>;
  track: ReturnType<typeof vi.fn>;
  untrack: ReturnType<typeof vi.fn>;
};

type MockRealtimeClient = {
  auth: {
    getUser: ReturnType<typeof vi.fn>;
  };
  channel: ReturnType<typeof vi.fn>;
  removeChannel: ReturnType<typeof vi.fn>;
};

type MockCreateClientFn = {
  (): MockRealtimeClient;
  mockReturnValue: (value: MockRealtimeClient) => void;
};

vi.mock('@tuturuuu/internal-api/realtime', () => ({
  createRealtimeClient: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserProfile: vi.fn(),
}));

vi.mock('@tuturuuu/utils/constants', () => ({
  DEV_MODE: false,
}));

describe('useBoardPresence', () => {
  let mockChannel: MockChannel;
  let mockClient: MockRealtimeClient;
  let presenceListeners: Map<string, PresenceListener>;

  beforeEach(() => {
    presenceListeners = new Map();

    mockChannel = {
      on: vi.fn(
        (
          type: string,
          config: { event?: string },
          callback: PresenceListener
        ) => {
          if (type === 'presence' && config.event) {
            presenceListeners.set(config.event, callback);
          }
          return mockChannel;
        }
      ),
      presenceState: vi.fn(() => ({})),
      subscribe: vi.fn((callback?: (status: string) => void) => {
        callback?.('SUBSCRIBED');
        return mockChannel;
      }),
      track: vi.fn(() => Promise.resolve('ok')),
      untrack: vi.fn(() => Promise.resolve('ok')),
    };

    mockClient = {
      auth: {
        getUser: vi.fn(() =>
          Promise.resolve({
            data: {
              user: {
                email: 'ada.auth@example.com',
                id: 'user-1',
              },
            },
          })
        ),
      },
      channel: vi.fn(() => mockChannel),
      removeChannel: vi.fn(() => Promise.resolve()),
    };

    (createRealtimeClient as unknown as MockCreateClientFn).mockReturnValue(
      mockClient
    );
    vi.mocked(getCurrentUserProfile).mockResolvedValue({
      avatar_url: 'https://example.com/ada.png',
      created_at: '2026-01-01T00:00:00.000Z',
      default_workspace_id: 'user-1',
      display_name: 'Ada Lovelace',
      email: 'ada@example.com',
      full_name: 'Ada Lovelace',
      id: 'user-1',
      new_email: null,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('tracks sanitized profile data on a private board realtime presence channel', async () => {
    const { result } = renderHook(() => useBoardPresence('board-1'));

    await act(async () => {
      await (result.current.updateLocation(
        { boardId: 'board-1', type: 'board' },
        { listStatusFilter: 'active' }
      ) as unknown as Promise<void>);
    });

    expect(mockClient.channel).toHaveBeenCalledWith('board-realtime-board-1', {
      config: {
        presence: {
          enabled: true,
          key: 'user-1',
        },
        private: true,
      },
    });
    expect(mockChannel.track).toHaveBeenCalledWith(
      expect.objectContaining({
        away: false,
        location: { boardId: 'board-1', type: 'board' },
        metadata: { listStatusFilter: 'active' },
        session_id: expect.any(String),
        user: {
          avatar_url: 'https://example.com/ada.png',
          display_name: 'Ada Lovelace',
          email: 'ada@example.com',
          id: 'user-1',
        },
      })
    );
  });

  it('does not create a channel while disabled', async () => {
    const { result } = renderHook(() =>
      useBoardPresence('board-1', { enabled: false })
    );

    await act(async () => {
      await (result.current.updateLocation({
        boardId: 'board-1',
        type: 'board',
      }) as unknown as Promise<void>);
    });

    expect(mockClient.channel).not.toHaveBeenCalled();
    expect(mockChannel.track).not.toHaveBeenCalled();
  });

  it('exposes board viewers from presence sync events', async () => {
    const viewerPresence = {
      location: { boardId: 'board-1', type: 'board' as const },
      online_at: '2026-01-01T00:00:00.000Z',
      session_id: 'session-2',
      user: {
        avatar_url: null,
        display_name: 'Guest Reviewer',
        email: 'guest@example.com',
        id: 'user-2',
      },
    };
    mockChannel.presenceState.mockReturnValue({
      'user-2': [viewerPresence],
    });
    const { result } = renderHook(() => useBoardPresence('board-1'));

    await act(async () => {
      await (result.current.updateLocation({
        boardId: 'board-1',
        type: 'board',
      }) as unknown as Promise<void>);
    });

    act(() => {
      presenceListeners.get('sync')?.();
    });

    expect(result.current.getBoardViewers('board-1')).toEqual([viewerPresence]);
  });

  describe('while the page is or is not in view', () => {
    let visibility: DocumentVisibilityState;
    const turn = (next: DocumentVisibilityState) =>
      act(async () => {
        visibility = next;
        document.dispatchEvent(new Event('visibilitychange'));
      });
    const onBoard = { boardId: 'board-1', type: 'board' as const };
    const said = () =>
      mockChannel.track.mock.calls.map(([{ away, location }]) => ({
        away,
        location,
      }));

    beforeEach(() => {
      vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
        () => visibility
      );
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('says nothing on a page that was never in view', async () => {
      visibility = 'hidden';
      const { result, unmount } = renderHook(() => useBoardPresence('board-1'));
      await act(async () => {
        await result.current.updateLocation(onBoard);
        await result.current.updateMetadata({ filter: 'mine' });
      });
      await turn('hidden');
      unmount();
      expect(createRealtimeClient).not.toHaveBeenCalled();
      expect(mockChannel.track).not.toHaveBeenCalled();
    });

    it('says where the person is as soon as the page comes into view', async () => {
      visibility = 'hidden';
      const { result } = renderHook(() => useBoardPresence('board-1'));
      await act(async () => {
        await result.current.updateLocation(onBoard);
      });
      await turn('visible');
      expect(said()).toEqual([{ away: false, location: onBoard }]);
    });

    it('opens no channel on coming into view when nobody asked for one', async () => {
      visibility = 'hidden';
      renderHook(() => useBoardPresence('board-1'));
      await turn('visible');
      expect(createRealtimeClient).not.toHaveBeenCalled();
    });

    it('says away when the page is hidden, and back when it returns', async () => {
      visibility = 'visible';
      const { result } = renderHook(() => useBoardPresence('board-1'));
      await act(async () => {
        await result.current.updateLocation(onBoard);
      });
      await turn('hidden');
      await act(async () => {
        await result.current.updateLocation({ ...onBoard, taskId: 'task-1' });
      });
      await turn('visible');
      expect(said()).toEqual([
        { away: false, location: onBoard },
        { away: true, location: onBoard },
        { away: true, location: { ...onBoard, taskId: 'task-1' } },
        { away: false, location: { ...onBoard, taskId: 'task-1' } },
      ]);
    });
  });
});
