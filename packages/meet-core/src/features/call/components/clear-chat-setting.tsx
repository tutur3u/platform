'use client';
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
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { MeetRoomController } from '../lib/room-controller';

/** Room admins clear the room chat for everyone after confirming. */
export function ClearChatSetting({
  room,
  disabled = !room,
  reason,
  describedBy,
}: {
  /** The connected call; chat can only be cleared from inside it. */
  room?: Pick<MeetRoomController, 'clearChat'>;
  disabled?: boolean;
  /** Why this person cannot clear it. */
  reason?: string;
  /** An element elsewhere on the page that gives the reason. */
  describedBy?: string;
}) {
  const t = useTranslations('meet.call');
  const hintId = useId();
  const clear = () =>
    room?.clearChat().catch(() => toast.error(t('clear_chat_failed')));
  return (
    <SettingItemTab
      layout="compact"
      title={t('clear_chat')}
      description={
        <span id={hintId}>
          {t('clear_chat_hint')}
          {reason && ` ${reason}`}
        </span>
      }
    >
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            size="sm"
            variant="destructive"
            disabled={disabled}
            aria-describedby={[hintId, describedBy].filter(Boolean).join(' ')}
          >
            {t('clear_chat_action')}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('clear_chat_confirm_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('clear_chat_confirm_description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={clear}>
              {t('clear_chat_action')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingItemTab>
  );
}
