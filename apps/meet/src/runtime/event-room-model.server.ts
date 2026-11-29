import '@tanstack/react-start/server-only';
import { notFound, redirect } from '@tanstack/react-router';
import {
  meetLocalePath,
  resolveEventRoomJoin,
} from '@tuturuuu/meet-core/features/event-rooms/resolve-event-room-join';
import { headers } from './request-context';

/**
 * Page model for a persistent event link (`/e/<slug>`). A joinable room
 * redirects into the normal `/r/<code>` flow; blocked outcomes render a
 * settled state.
 */
export async function eventRoomModel(slug: string, locale: string) {
  const resolution = await resolveEventRoomJoin(slug, await headers());
  if (resolution.status === 'not_found') throw notFound();
  if (resolution.status === 'ready')
    throw redirect({
      href: meetLocalePath(
        locale,
        `/r/${encodeURIComponent(resolution.roomCode)}`
      ),
    });
  return {
    kind: 'event-room' as const,
    resolution,
    returnTo: meetLocalePath(locale, `/e/${slug}`),
  };
}
