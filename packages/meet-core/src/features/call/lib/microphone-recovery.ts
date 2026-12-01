import { mediaNavigator, watchMediaResume } from './media-resume';

// The SFU garbage-collects a publication after 30 seconds without packets.
const PUBLICATION_IDLE_MS = 30_000;
const NATIVE_UNMUTE_GRACE_MS = 750;

export function watchMicrophoneRecovery(
  document: Document,
  microphone: MediaStreamTrack | undefined,
  reacquire: (afterSystemMute?: boolean) => void,
  republish: () => void
) {
  const audioSession = mediaNavigator(document)?.audioSession;
  let mutedAt = microphone?.muted ? Date.now() : undefined;
  let mutedDuringInterruption = false;
  let unmuteTimer: ReturnType<typeof setTimeout> | undefined;
  const muted = () => {
    if (mutedAt !== undefined) return;
    mutedAt = Date.now();
    mutedDuringInterruption = audioSession?.state === 'interrupted';
  };
  const canResume = () =>
    document.visibilityState === 'visible' &&
    audioSession?.state !== 'interrupted';
  const reconcile = () => {
    if (!canResume()) return;
    if (!microphone || microphone.readyState === 'ended') {
      clearTimeout(unmuteTimer);
      reacquire();
      return;
    }
    // A live muted track may reflect the browser's own pause control.
    if (microphone.muted) {
      muted();
      return;
    }
    if (mutedAt === undefined) return;
    clearTimeout(unmuteTimer);
    const idle = Date.now() - mutedAt;
    mutedAt = undefined;
    mutedDuringInterruption = false;
    if (idle >= PUBLICATION_IDLE_MS && microphone.enabled) republish();
  };
  microphone?.addEventListener('ended', reconcile);
  microphone?.addEventListener('mute', muted);
  microphone?.addEventListener('unmute', reconcile);
  const stopWatching = watchMediaResume(
    document,
    (afterAudioInterruption) => {
      reconcile();
      if (
        afterAudioInterruption &&
        mutedDuringInterruption &&
        microphone?.enabled &&
        microphone.readyState === 'live' &&
        microphone.muted
      ) {
        clearTimeout(unmuteTimer);
        unmuteTimer = setTimeout(() => {
          if (canResume() && microphone.enabled && microphone.muted)
            reacquire(true);
        }, NATIVE_UNMUTE_GRACE_MS);
      }
    },
    true
  );
  reconcile();
  return () => {
    stopWatching();
    clearTimeout(unmuteTimer);
    microphone?.removeEventListener('ended', reconcile);
    microphone?.removeEventListener('mute', muted);
    microphone?.removeEventListener('unmute', reconcile);
  };
}
