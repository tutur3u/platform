import { connectRoom, type RoomState } from '../../multiplayer/room-client.ts';
import {
  ROOM_PROTOCOL,
  ROOM_SOCKET_PATH,
} from '../../multiplayer/room-protocol.ts';
import { readHallAccount } from './explore-sign-in.ts';

export type ExploreRoomConnection = {
  leave: () => void;
  dispose: () => void;
  move: (dx: number, dz: number) => void;
};

export type ExploreRoomConnector = (
  onState: (state: RoomState) => void,
  binding: string
) => ExploreRoomConnection;

/** Opens the hall room socket on the current origin. */
export const connectHallRoom: ExploreRoomConnector = (onState, binding) => {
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
    const account = await readHallAccount();
    checking = false;
    if (!stopped && (account?.binding !== binding || generation() !== initial))
      connection.leave();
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
  const connection = connectRoom(
    url,
    (state) => {
      if (state.status !== 'joining' && state.status !== 'joined')
        stopWatching();
      onState(state);
    },
    [ROOM_PROTOCOL, binding]
  );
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
