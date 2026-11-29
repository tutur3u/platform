import { EventRoomJoinState } from '@tuturuuu/meet-core/features/event-rooms/event-room-join-state';
import {
  meetLocalePath,
  resolveEventRoomJoin,
} from '@tuturuuu/meet-core/features/event-rooms/resolve-event-room-join';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';

interface EventRoomPageProps {
  params: Promise<{ locale: string; slug: string }>;
}

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Persistent event link (`/e/<slug>`). A joinable room hands off to the
 * normal room flow at `/r/<code>`, which owns guest admission, waiting room
 * and device checks; every other outcome renders a settled state here.
 */
export default async function EventRoomPage({ params }: EventRoomPageProps) {
  await connection();
  const { locale, slug } = await params;
  const resolution = await resolveEventRoomJoin(slug, await headers());

  if (resolution.status === 'not_found') notFound();
  if (resolution.status === 'ready')
    redirect(
      meetLocalePath(locale, `/r/${encodeURIComponent(resolution.roomCode)}`)
    );

  return (
    <EventRoomJoinState
      resolution={resolution}
      returnTo={meetLocalePath(locale, `/e/${slug}`)}
    />
  );
}
