import { listRooms, mutateRoom, withEventRoomAdmin } from './operations';

export const GET = withEventRoomAdmin(listRooms);
export const POST = withEventRoomAdmin((request, actorId) =>
  mutateRoom(request, actorId, { action: 'create' })
);
