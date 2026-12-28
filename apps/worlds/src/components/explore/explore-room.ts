import { WORLDS_SESSION_STATUS_PATH } from '../../mount.ts';
import { connectRoom, type RoomState } from '../../multiplayer/room-client.ts';
import { ROOM_SOCKET_PATH } from '../../multiplayer/room-protocol.ts';

export type ExploreRoomConnection = {
  leave: () => void;
  dispose: () => void;
  move: (dx: number, dz: number) => void;
};

export type ExploreRoomConnector = (
  onState: (state: RoomState) => void
) => ExploreRoomConnection;

/** Opens the hall room socket on the current origin. */
export const connectHallRoom: ExploreRoomConnector = (onState) => {
  const url = new URL(ROOM_SOCKET_PATH, window.location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const generation = () =>
    document.cookie
      .split(';')
      .map((value) => value.trim())
      .find((value) => value.startsWith('__Secure-worlds_join='));
  const initial = generation();
  let timer: number | undefined;
  let stopped = false;
  let nextCheck = Date.now() + 30_000;
  let checking = false;
  // At most 30 requests per 15-minute room lease, even if a hidden tab
  // resumes late. No retry on a denied or unavailable identity check.
  let remaining = 30;
  async function revalidate() {
    checking = true;
    remaining--;
    nextCheck = Date.now() + 30_000;
    try {
      const response = await fetch(WORLDS_SESSION_STATUS_PATH, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!stopped && (response.status !== 204 || generation() !== initial))
        connection.leave();
    } catch {
      if (!stopped) connection.leave();
    } finally {
      checking = false;
    }
  }
  function stopWatching() {
    stopped = true;
    window.clearInterval(timer);
    window.removeEventListener('focus', check);
  }
  function check() {
    if (stopped) return;
    if (generation() !== initial) return connection.leave();
    if (!checking && Date.now() >= nextCheck) {
      if (!remaining) return connection.leave();
      void revalidate();
    }
  }
  timer = window.setInterval(check, 2000);
  window.addEventListener('focus', check);
  const connection = connectRoom(url, (state) => {
    if (state.status !== 'joining' && state.status !== 'joined') stopWatching();
    onState(state);
  });
  return {
    leave: connection.leave,
    dispose() {
      stopWatching();
      connection.dispose();
    },
    move(dx, dz) {
      check();
      if (!stopped && !checking) connection.move(dx, dz);
    },
  };
};
