import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { EventRoomsClient } from './_components/event-rooms-client';
import { requireEventRoomAdmin } from './_lib/require-event-room-admin';

export const metadata: Metadata = {
  title: 'Event rooms',
  description: 'Persistent Meet links for events.',
};

interface Props {
  params: Promise<{ wsId: string }>;
}

export default async function MeetEventRoomsPage({ params }: Props) {
  await connection();
  const { wsId } = await params;
  await requireEventRoomAdmin(wsId);
  const t = await getTranslations('meet-event-rooms');

  return (
    <div className="space-y-6">
      <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
      <EventRoomsClient baseHref={`/${wsId}/meet/event-rooms`} />
    </div>
  );
}
