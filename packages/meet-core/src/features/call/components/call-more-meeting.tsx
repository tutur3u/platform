'use client';

import { Info, Maximize, Minimize, UserPlus } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';
import { useCallShortLinks } from './call-short-link-context';
import { ControlButton } from './control-button';
import { requestMeetingInfo } from './meeting-info-request';

const subscribeFullscreen = (change: () => void) => {
  document.addEventListener('fullscreenchange', change);
  return () => document.removeEventListener('fullscreenchange', change);
};
const readFullscreen = () => !!document.fullscreenElement;
const fullscreenSupported = () =>
  typeof document !== 'undefined' && !!document.fullscreenEnabled;

/**
 * More tiles about the meeting itself: its info, inviting people, and full
 * screen for the whole call.
 */
export function CallMoreMeetingTiles() {
  const t = useTranslations('meet.call');
  const shortLinks = useCallShortLinks();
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
  return (
    <>
      <ControlButton
        icon={Info}
        label={t('meeting_info.button')}
        opens="dialog"
        onClick={requestMeetingInfo}
      />
      {shortLinks && (
        <ControlButton
          icon={UserPlus}
          label={t('more_invite')}
          opens="dialog"
          onClick={() => shortLinks.setShareOpen(true)}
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
