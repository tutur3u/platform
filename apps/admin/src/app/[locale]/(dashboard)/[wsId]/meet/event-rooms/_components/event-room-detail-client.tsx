'use client';

import { Pencil } from '@tuturuuu/icons';
import type { MeetEventRoom } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  eventRoomMutationMessage,
  useEventRoom,
  useUpdateEventRoom,
} from '../_lib/event-room-queries';
import { CopyLinkRow } from './copy-link-row';
import { EventRoomDangerActions } from './event-room-danger-actions';
import { EventRoomFormDialog } from './event-room-form-dialog';
import { EventRoomQr } from './event-room-qr';
import { EventRoomQueryError } from './event-room-query-state';
import { EventRoomStatusBadge } from './event-room-status-badge';

function KillSwitch({ room }: { room: MeetEventRoom }) {
  const t = useTranslations('meet-event-rooms');
  const update = useUpdateEventRoom(room.slug);
  const id = `event-room-joins-${room.id}`;
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-destructive/30 p-4">
      <div className="min-w-0 space-y-1">
        <Label htmlFor={id}>{t('joins_enabled')}</Label>
        <p className="text-muted-foreground text-sm">
          {t('joins_enabled_hint')}
        </p>
      </div>
      <Switch
        id={id}
        checked={room.enabled}
        disabled={update.isPending || room.archivedAt !== null}
        onCheckedChange={(enabled) =>
          update.mutate(
            { enabled },
            {
              onSuccess: () =>
                toast.success(enabled ? t('joins_resumed') : t('joins_paused')),
              onError: (error) =>
                toast.error(
                  t(`mutation_errors.${eventRoomMutationMessage(error)}`)
                ),
            }
          )
        }
      />
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div aria-busy className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_1fr]">
      <Skeleton className="aspect-square w-full" />
      <div className="space-y-4">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    </div>
  );
}

export function EventRoomDetailClient({
  slug,
  listHref,
}: {
  slug: string;
  listHref: string;
}) {
  const t = useTranslations('meet-event-rooms');
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const query = useEventRoom(slug);

  if (query.isPending) return <DetailSkeleton />;
  if (query.isError)
    return (
      <EventRoomQueryError
        error={query.error}
        onRetry={() => query.refetch()}
      />
    );

  const { room } = query.data;
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-semibold text-2xl tracking-tight">
              {room.title}
            </h1>
            <EventRoomStatusBadge room={room} />
          </div>
          <p className="break-all text-muted-foreground text-sm">
            /meet/e/{room.slug}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={room.archivedAt !== null}
            onClick={() => setEditing(true)}
          >
            <Pencil className="h-4 w-4" />
            {t('edit')}
          </Button>
          <EventRoomDangerActions
            room={room}
            onDeleted={() => router.push(listHref)}
          />
        </div>
      </header>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_1fr]">
        <EventRoomQr room={room} />
        <div className="min-w-0 space-y-4">
          {room.shortUrl.trim() && (
            <CopyLinkRow label={t('short_link')} url={room.shortUrl} />
          )}
          <CopyLinkRow label={t('join_link')} url={room.joinUrl} />
          <KillSwitch room={room} />
        </div>
      </div>
      <EventRoomFormDialog
        open={editing}
        onOpenChange={setEditing}
        room={room}
      />
    </div>
  );
}
