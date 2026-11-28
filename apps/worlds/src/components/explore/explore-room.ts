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
  return connectRoom(url, onState);
};
