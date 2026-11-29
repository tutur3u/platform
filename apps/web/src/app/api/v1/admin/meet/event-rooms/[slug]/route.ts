import { getRoom, mutateRoom, withEventRoomAdmin } from '../operations';

type Params = { slug: string };

export const GET = withEventRoomAdmin<Params>((_request, _actorId, { slug }) =>
  getRoom(slug)
);
export const PATCH = withEventRoomAdmin<Params>((request, actorId, { slug }) =>
  mutateRoom(request, actorId, { action: 'update', slug })
);
export const DELETE = withEventRoomAdmin<Params>((request, actorId, { slug }) =>
  mutateRoom(request, actorId, { action: 'delete', slug })
);
