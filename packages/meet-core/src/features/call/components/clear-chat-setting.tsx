'use client';
import { Trash2 } from '@tuturuuu/icons';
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
import type { MeetRoomController } from '../lib/room-controller';

/** Room admins clear the room chat for everyone after confirming. */
export function ClearChatSetting({
  room,
}: {
  room: Pick<MeetRoomController, 'clearChat'>;
}) {
  const t = useTranslations('meet.call');
  const clear = () =>
    room.clearChat().catch(() => toast.error(t('clear_chat_failed')));
  return (
    <SettingItemTab
      layout="compact"
      icon={<Trash2 className="size-4" />}
      title={t('clear_chat')}
      description={t('clear_chat_hint')}
    >
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button size="sm" variant="destructive">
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
