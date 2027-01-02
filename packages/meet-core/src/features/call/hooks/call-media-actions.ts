'use client';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type RefObject, useRef, useState } from 'react';
import {
  getMediaErrorDiagnostic,
  getMediaErrorKey,
  isScreenShareCancelled,
} from '../lib/media-error';
import { encodeRoomCode } from '../lib/room-code';
import type { MeetRoomController } from '../lib/room-controller';

export type CallDevice = 'microphone' | 'camera' | 'screen';

/** While the microphone shows as on, a press only ever mutes, however often. */
export function microphonePress(
  room: Pick<
    MeetRoomController,
    'media' | 'muteMicrophone' | 'toggleMicrophone'
  >
) {
  const on = room.media.audioEnabled;
  const press = on ? room.muteMicrophone : room.toggleMicrophone;
  return [press, 'microphone', on] as const;
}

/** What the microphone, camera and share buttons do, wherever they are. */
export function callDevicePresses(
  room: MeetRoomController,
  sharedAudio: {
    microphonePaused: boolean;
    useOwnMicrophone: () => Promise<void>;
  },
  run: (
    action: () => Promise<void>,
    device: CallDevice,
    turnsOff?: boolean
  ) => void
) {
  const { media } = room;
  return {
    micOn: !sharedAudio.microphonePaused && media.audioEnabled,
    onMicrophone: () =>
      sharedAudio.microphonePaused
        ? run(sharedAudio.useOwnMicrophone, 'microphone')
        : run(...microphonePress(room)),
    onCamera: () => run(room.toggleCamera, 'camera', media.videoEnabled),
    onStop: () => run(room.toggleScreenShare, 'screen', true),
  };
}

/**
 * Runs one device action at a time per device, marks it busy for the
 * controls, and turns a failure into one replaceable toast (with a phone
 * hand-off when this browser cannot share its screen).
 */
export function useCallMediaActions(
  meetingId: string,
  leftRef: RefObject<boolean>
) {
  const t = useTranslations('meet.call');
  const [busyDevices, setBusyDevices] = useState<
    Partial<Record<CallDevice, boolean>>
  >({});
  const pending = useRef(new Set<CallDevice>());
  const runMediaAction = async (
    action: () => Promise<void>,
    device: CallDevice,
    /** The device is on, so this action turns it off. */
    turnsOff = false
  ) => {
    if (leftRef.current) return;
    if (pending.current.has(device)) {
      // Off never waits for the connection that turning on still needs.
      if (turnsOff) await action().catch(() => undefined);
      return;
    }
    pending.current.add(device);
    setBusyDevices((current) => ({ ...current, [device]: true }));
    const id = `meet-media-${device}`;
    try {
      await action();
      toast.dismiss(id);
    } catch (error) {
      if (device === 'screen' && isScreenShareCancelled(error)) {
        toast.dismiss(id);
      } else if (!leftRef.current) {
        const key = getMediaErrorKey(error, device);
        toast.error(t(key), {
          id,
          action:
            device === 'screen' &&
            ['screen_browser_unsupported', 'screen_permission_denied'].includes(
              key
            ) &&
            MEETING_APP === 'meet'
              ? {
                  label: t('share_from_mobile_app'),
                  onClick: () => {
                    window.location.assign(
                      `https://tuturuuu.com/personal/meet?room=${encodeRoomCode(meetingId)}`
                    );
                  },
                }
              : undefined,
          description:
            key === 'media_failed'
              ? t('media_error_code', { code: getMediaErrorDiagnostic(error) })
              : undefined,
        });
      }
    } finally {
      pending.current.delete(device);
      setBusyDevices((current) => ({ ...current, [device]: false }));
    }
  };
  return { busyDevices, runMediaAction };
}
