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
import { useFormatter, useTranslations } from 'next-intl';
import type { MeetRoomController } from '../lib/room-controller';
import { useMeetingTimeZone } from './meeting-local-time';

/** A staff host's six-hour event admission window, as one settings row. */
export function EventModeSetting({
  room,
  activeUntil,
}: {
  room: Pick<MeetRoomController, 'updateSettings'>;
  /** Expiry of the running event window, if one is active. */
  activeUntil?: number;
}) {
  const t = useTranslations('meet.call');
  const format = useFormatter();
  // The viewer's zone after hydration; the provider's UTC before it.
  const timeZone = useMeetingTimeZone();
  return (
    <SettingItemTab
      layout="compact"
      title={t('guest_join.event_mode_title')}
      description={
        activeUntil
          ? t('guest_join.event_mode_active', {
              time: format.dateTime(activeUntil, {
                timeStyle: 'short',
                timeZone,
              }),
            })
          : t('guest_join.event_mode_hint')
      }
    >
      {activeUntil ? (
        <AlertDialog key={activeUntil}>
          <AlertDialogTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              aria-label={t('guest_join.event_mode_disable')}
            >
              {t('guest_join.event_mode_turn_off')}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('guest_join.event_mode_disable')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('guest_join.event_mode_disable_description')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() =>
                  room.updateSettings({ eventMode: { disable: activeUntil } })
                }
              >
                {t('guest_join.event_mode_disable')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : (
        <Button
          size="sm"
          variant="outline"
          aria-label={t('guest_join.event_mode_enable')}
          onClick={() => room.updateSettings({ eventMode: true })}
        >
          {t('guest_join.event_mode_turn_on')}
        </Button>
      )}
    </SettingItemTab>
  );
}
