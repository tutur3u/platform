'use client';

import { Archive, ArchiveRestore, Trash2 } from '@tuturuuu/icons';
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
  useDeleteEventRoom,
  useUpdateEventRoomState,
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

/** Archive or restore, and delete, each behind a confirmation. */
export function EventRoomDangerActions({
  room,
  onDeleted,
}: {
  room: MeetEventRoom;
  onDeleted: () => void;
}) {
  const t = useTranslations('meet-event-rooms');
  const update = useUpdateEventRoomState(room.id);
  const remove = useDeleteEventRoom(room.id);
  const archived = room.archivedAt !== null;

  const setArchived = (next: boolean) =>
    update.mutate(
      { archived: next },
      {
        onSuccess: () => toast.success(next ? t('archived') : t('restored')),
        onError: () => toast.error(t('save_failed')),
      }
    );

  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmAction
        trigger={
          <Button size="sm" variant="outline" disabled={update.isPending}>
            {archived ? (
              <ArchiveRestore className="h-4 w-4" />
            ) : (
              <Archive className="h-4 w-4" />
            )}
            {archived ? t('restore') : t('archive')}
          </Button>
        }
        title={archived ? t('restore_title') : t('archive_title')}
        description={
          archived
            ? t('restore_description', { title: room.title })
            : t('archive_description', { title: room.title })
        }
        confirmLabel={archived ? t('restore') : t('archive')}
        pending={update.isPending}
        onConfirm={() => setArchived(!archived)}
      />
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
            onError: () => toast.error(t('save_failed')),
          })
        }
      />
    </div>
  );
}
