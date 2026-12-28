// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { connectHallRoom } from './explore-room.ts';

const leave = vi.hoisted(() => vi.fn());
vi.mock('../../multiplayer/room-client.ts', () => ({
  connectRoom: (_url: URL, notify: (state: { status: string }) => void) => {
    notify({ status: 'joined' });
    return {
      leave: () => {
        leave();
        notify({ status: 'idle' });
      },
      move: vi.fn(),
      dispose: vi.fn(),
    };
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([401, 503])(
  'ends a room even when the generation cookie survived (%i)',
  async (status) => {
    vi.useFakeTimers();
    const check = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status }));
    vi.stubGlobal('fetch', check);
    const room = connectHallRoom(vi.fn());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(check).toHaveBeenCalledOnce();
    expect(leave).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(leave).toHaveBeenCalledOnce();
    expect(check).toHaveBeenCalledTimes(2);
    room.dispose();
  }
);

it('does not keep probing after disposal', async () => {
  vi.useFakeTimers();
  const check = vi.fn();
  vi.stubGlobal('fetch', check);
  const room = connectHallRoom(vi.fn());
  room.dispose();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(check).not.toHaveBeenCalled();
});
