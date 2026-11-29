'use client';

import { Archive, Trash2 } from '@tuturuuu/icons';
import type { MeetEventRoom } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  eventRoomMutationMessage,
  useArchiveEventRoom,
  useDeleteEventRoom,
} from '../_lib/event-room-queries';

function ConfirmAction({
  trigger,
  title,
  description,
  confirmLabel,
  destructive = false,
  pending,
  onConfirm,
}: {
  trigger: ReactNode;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  pending: boolean;
  onConfirm: () => void;
}) {
  const t = useTranslations('meet-event-rooms');
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={onConfirm}
            className={
              destructive
                ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
                : undefined
            }
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Archive (permanent; the slug stays reserved) and delete, each confirmed. */
export function EventRoomDangerActions({
  room,
  onDeleted,
}: {
  room: MeetEventRoom;
  onDeleted: () => void;
}) {
  const t = useTranslations('meet-event-rooms');
  const archive = useArchiveEventRoom(room.slug);
  const remove = useDeleteEventRoom(room.slug);
  const failed = (error: unknown) =>
    toast.error(t(`mutation_errors.${eventRoomMutationMessage(error)}`));

  return (
    <div className="flex flex-wrap gap-2">
      {room.archivedAt === null && (
        <ConfirmAction
          trigger={
            <Button size="sm" variant="outline" disabled={archive.isPending}>
              <Archive className="h-4 w-4" />
              {t('archive')}
            </Button>
          }
          title={t('archive_title')}
          description={t('archive_description', { title: room.title })}
          confirmLabel={t('archive')}
          pending={archive.isPending}
          onConfirm={() =>
            archive.mutate(undefined, {
              onSuccess: () => toast.success(t('archived')),
              onError: failed,
            })
          }
        />
      )}
      <ConfirmAction
        trigger={
          <Button size="sm" variant="destructive" disabled={remove.isPending}>
            <Trash2 className="h-4 w-4" />
            {t('delete')}
          </Button>
        }
        title={t('delete_title')}
        description={t('delete_description', { title: room.title })}
        confirmLabel={t('delete')}
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              toast.success(t('deleted'));
              onDeleted();
            },
            onError: failed,
          })
        }
      />
    </div>
  );
}
