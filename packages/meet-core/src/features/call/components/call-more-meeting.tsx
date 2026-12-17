'use client';

import { Info, Maximize, Minimize } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';
import { ControlButton } from './control-button';
import {
  readMeetingInfoInBar,
  requestMeetingInfo,
  subscribeMeetingInfoInBar,
} from './meeting-info-request';

const subscribeFullscreen = (change: () => void) => {
  document.addEventListener('fullscreenchange', change);
  return () => document.removeEventListener('fullscreenchange', change);
};
const readFullscreen = () => !!document.fullscreenElement;
const fullscreenSupported = () =>
  typeof document !== 'undefined' && !!document.fullscreenEnabled;

/**
 * More tiles about the meeting itself: its info, where the bar has no room
 * for that button, and full screen for the whole call. Sharing stays in Room
 * guidance (the short link tile).
 */
export function CallMoreMeetingTiles() {
  const t = useTranslations('meet.call');
  const fullscreen = useSyncExternalStore(
    subscribeFullscreen,
    readFullscreen,
    () => false
  );
  const canFullscreen = useSyncExternalStore(
    subscribeFullscreen,
    fullscreenSupported,
    () => false
  );
  const infoInBar = useSyncExternalStore(
    subscribeMeetingInfoInBar,
    readMeetingInfoInBar,
    () => false
  );
  return (
    <>
      {!infoInBar && (
        <ControlButton
          icon={Info}
          label={t('meeting_info.button')}
          opens="dialog"
          onClick={requestMeetingInfo}
        />
      )}
      {canFullscreen && (
        <ControlButton
          active={fullscreen}
          icon={fullscreen ? Minimize : Maximize}
          label={t(fullscreen ? 'more_exit_fullscreen' : 'more_fullscreen')}
          onClick={() =>
            void (
              fullscreen
                ? document.exitFullscreen()
                : document.documentElement.requestFullscreen()
            ).catch(() => undefined)
          }
        />
      )}
    </>
  );
}
