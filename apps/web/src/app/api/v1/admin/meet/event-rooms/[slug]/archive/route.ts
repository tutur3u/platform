import { mutateRoom, withEventRoomAdmin } from '../../operations';

export const POST = withEventRoomAdmin<{ slug: string }>(
  (request, actorId, { slug }) =>
    mutateRoom(request, actorId, { action: 'archive', slug })
);
