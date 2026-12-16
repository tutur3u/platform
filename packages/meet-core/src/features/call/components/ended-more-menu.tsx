'use client';
import {
  ListPlus,
  MoreHorizontal,
  RotateCcw,
  Settings2,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { openMeetSettings } from '../../meet-settings/open-settings';
import { EndedManualTask } from './ended-manual-task';
import { useRestoreRoom } from './restore-room-button';

/**
 * The recap's one quiet overflow menu. It holds everything that is not
 * Back to Meet, New meeting or the meeting document, each behind its
 * existing permission.
 */
export function EndedMoreMenu({
  accountId,
  wsId,
  meetingId,
  disabled,
  canRestore,
  canAddTask,
  onRestored,
}: {
  accountId: string;
  wsId: string;
  meetingId: string;
  disabled?: boolean;
  canRestore: boolean;
  canAddTask: boolean;
  /** Defaults to reloading the page into the restored room. */
  onRestored?: () => void;
}) {
  const t = useTranslations('meet.call');
  const ai = useTranslations('meet.ai');
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRestoreRoom(accountId, meetingId, onRestored);
  const [draftId, setDraftId] = useState<string | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            disabled={disabled}
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
            {t('ended_more')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {canAddTask && (
            <DropdownMenuItem onSelect={() => setDraftId(crypto.randomUUID())}>
              <ListPlus className="size-4" aria-hidden="true" />
              {ai('manual_task')}
            </DropdownMenuItem>
          )}
          {canRestore && (
            <DropdownMenuItem
              disabled={disabled || restore.pending}
              onSelect={restore.restore}
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              {t(restore.pending ? 'restoring_call' : 'restore_call')}
            </DropdownMenuItem>
          )}
          {(canAddTask || canRestore) && <DropdownMenuSeparator />}
          <DropdownMenuItem
            onSelect={() => openMeetSettings(undefined, trigger.current)}
          >
            <Settings2 className="size-4" aria-hidden="true" />
            {t('settings_title')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {restore.error && (
        <p role="alert" className="text-center text-destructive text-sm">
          {restore.error}
        </p>
      )}
      <EndedManualTask
        wsId={wsId}
        meetingId={meetingId}
        draftId={draftId}
        onClose={() => setDraftId(null)}
      />
    </>
  );
}
