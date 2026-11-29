import { getRoom, mutateRoom, withEventRoomAdmin } from '../operations';
import { searchPeople } from '../people';

type Params = { slug: string };

export const GET = withEventRoomAdmin<Params>((request, actorId, { slug }) =>
  slug === 'people' && request.nextUrl.searchParams.has('query')
    ? searchPeople(request, actorId)
    : getRoom(slug)
);
export const PATCH = withEventRoomAdmin<Params>((request, actorId, { slug }) =>
  mutateRoom(request, actorId, { action: 'update', slug })
);
export const DELETE = withEventRoomAdmin<Params>((request, actorId, { slug }) =>
  mutateRoom(request, actorId, { action: 'delete', slug })
);
