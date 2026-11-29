import type { Metadata } from 'next';
import { connection } from 'next/server';
import { EventRoomDetailClient } from '../_components/event-room-detail-client';
import { requireEventRoomAdmin } from '../_lib/require-event-room-admin';

export const metadata: Metadata = {
  title: 'Event room',
  description: 'Join links, QR code and controls for a Meet event room.',
};

interface Props {
  params: Promise<{ wsId: string; roomId: string }>;
}

export default async function MeetEventRoomPage({ params }: Props) {
  await connection();
  const { wsId, roomId } = await params;
  await requireEventRoomAdmin(wsId);

  return (
    <EventRoomDetailClient
      roomId={roomId}
      listHref={`/${wsId}/meet/event-rooms`}
    />
  );
}
