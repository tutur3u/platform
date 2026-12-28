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
  function stopWatching() {
    window.clearInterval(timer);
    window.removeEventListener('focus', check);
  }
  function check() {
    if (generation() !== initial) connection.leave();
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
      connection.move(dx, dz);
    },
  };
};
