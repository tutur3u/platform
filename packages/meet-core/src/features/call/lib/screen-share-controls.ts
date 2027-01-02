import type { MeetMediaState } from '@tuturuuu/realtime/meet';
import type { Dispatch, SetStateAction } from 'react';
import { SCREEN_CAPTURE_OPTIONS } from './screen-capture';
import { isScreenSmooth, setScreenSmooth } from './sender-profile';

type Ref<T> = { current: T };

const stopTracks = (stream: MediaStream | null) => {
  for (const track of stream?.getTracks() ?? []) track.stop();
};

/** Opens the browser's picker. It must be reached within the press itself. */
async function captureScreen() {
  if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function')
    throw new DOMException('Screen capture unavailable', 'NotSupportedError');
  const display = await navigator.mediaDevices.getDisplayMedia(
    SCREEN_CAPTURE_OPTIONS
  );
  if (!display.getVideoTracks().length) {
    stopTracks(display);
    throw new DOMException('No screen track', 'NotSupportedError');
  }
  return display;
}

/**
 * A closed picker. Browsers report it as they report a missing permission of
 * the operating system, which Chromium names in the message.
 */
const isPickerClosed = (error: unknown) =>
  error instanceof DOMException &&
  error.name === 'NotAllowedError' &&
  !/system/iu.test(error.message);

/** Starts, switches and stops this person's screen share. */
export function createScreenShareControls({
  activeRef,
  canCapture,
  localStreamRef,
  screenStreamRef,
  mediaRef,
  setScreenStream,
  applyMedia,
}: {
  activeRef: Ref<boolean>;
  canCapture: () => boolean;
  localStreamRef: Ref<MediaStream | null>;
  screenStreamRef: Ref<MediaStream | null>;
  mediaRef: Ref<MeetMediaState>;
  setScreenStream: Dispatch<SetStateAction<MediaStream | null>>;
  applyMedia: (
    media: MeetMediaState,
    stream: MediaStream | null
  ) => Promise<void>;
}) {
  let pending = false;
  /** The share this person ended: with the button or in the browser's own bar. */
  let endedShare: MediaStream | null = null;
  /** The sound was muted in this share. It holds while a choice has no sound. */
  let soundMuted = false;
  const publish = (screenEnabled: boolean) =>
    applyMedia({ ...mediaRef.current, screenEnabled }, localStreamRef.current);

  /**
   * Capture ends before the room is told, so a lost connection cannot keep or
   * bring back a share this person stopped. A failed close is not reported:
   * the share is over, and `applyMedia` republishes what is left.
   */
  const stopScreenShare = async () => {
    const display = screenStreamRef.current;
    endedShare = display;
    screenStreamRef.current = null;
    setScreenStream(null);
    stopTracks(display);
    await publish(false).catch(() => undefined);
  };

  /** Makes a capture the current share; `applyMedia` then sends it. */
  const adopt = (display: MediaStream) => {
    screenStreamRef.current = display;
    setScreenStream(display);
    // Ending the share from the browser's own bar must update the room too.
    display.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (screenStreamRef.current === display) void stopScreenShare();
    });
    for (const track of display.getAudioTracks())
      track.addEventListener('ended', () => {
        if (
          screenStreamRef.current === display &&
          mediaRef.current.screenEnabled
        )
          void publish(true).catch(() => undefined);
      });
  };

  const startScreenShare = async () => {
    const display = await captureScreen();
    if (!activeRef.current || !canCapture()) return stopTracks(display);
    soundMuted = false;
    adopt(display);
    try {
      await publish(true);
    } catch (error) {
      // Capture must not continue invisibly after publication fails.
      stopTracks(display);
      // Ended by this person: nothing is left to undo or report.
      if (endedShare === display) return;
      screenStreamRef.current = null;
      setScreenStream(null);
      // Restore rendered state and presence through the same media flow.
      await publish(false).catch(() => undefined);
      throw error;
    }
  };

  const alone = async (operation: () => Promise<void>) => {
    if (pending || !canCapture()) return;
    pending = true;
    try {
      await operation();
    } finally {
      pending = false;
    }
  };

  return {
    // Stopping works even while the share is still being published.
    toggleScreenShare: () =>
      mediaRef.current.screenEnabled
        ? stopScreenShare()
        : alone(startScreenShare),
    /**
     * Shares something else. The others keep seeing the current share until the
     * new one is chosen, and a closed picker changes nothing.
     */
    switchScreenShare: () =>
      alone(async () => {
        const before = screenStreamRef.current;
        if (!before) return;
        let display: MediaStream;
        try {
          display = await captureScreen();
        } catch (error) {
          if (isPickerClosed(error)) return;
          throw error;
        }
        // The share ended while the picker was open, so nothing replaces it.
        if (
          screenStreamRef.current !== before ||
          !activeRef.current ||
          !canCapture()
        )
          return stopTracks(display);
        const [old] = before.getVideoTracks();
        const [next] = display.getVideoTracks();
        if (old && next) setScreenSmooth(next, isScreenSmooth(old));
        // Sound that was muted stays muted until this person turns it on, also
        // after a choice without sound. An ended track still says how it was.
        const sounds = before.getAudioTracks();
        if (sounds.length) soundMuted = sounds.every((track) => !track.enabled);
        for (const track of display.getAudioTracks())
          track.enabled = !soundMuted;
        adopt(display);
        stopTracks(before);
        try {
          // The same publication gets the new picture (`syncPublishedSenders`).
          await publish(true);
        } catch (error) {
          if (endedShare !== display) throw error;
        }
      }),
  };
}
