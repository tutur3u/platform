import { useEffect, useMemo, type RefObject, useState } from 'react';
import { type CallState, localMediaLocks } from '../lib/call-state';
import { createLocalMediaControls } from '../lib/local-media-controls';
import { mediaNavigator } from '../lib/media-resume';
import { watchMicrophoneRecovery } from '../lib/microphone-recovery';

type ControlsOptions = Parameters<typeof createLocalMediaControls>[0];

/** Bind local capture recovery to the current microphone and room lifetime. */
export function useLocalMediaControls({
  activeRef,
  canCapture,
  effects,
  localStreamRef,
  screenStreamRef,
  mediaRef,
  setLocalStream,
  setScreenStream,
  applyMedia,
  microphone,
  microphoneEnabled,
  stateRef,
  resetPublisher,
}: Omit<ControlsOptions, 'canRecoverMicrophone' | 'setMicrophoneMissing'> & {
  microphone: MediaStreamTrack | undefined;
  microphoneEnabled: boolean;
  stateRef: RefObject<CallState>;
  resetPublisher: (recover?: boolean) => void;
}) {
  const [microphoneMissing, setMicrophoneMissing] = useState(false);
  const controls = useMemo(
    () =>
      createLocalMediaControls({
        activeRef,
        canCapture,
        canRecoverMicrophone: () =>
          document.visibilityState === 'visible' &&
          mediaNavigator(document)?.audioSession?.state !== 'interrupted' &&
          !localMediaLocks(stateRef.current).audio,
        setMicrophoneMissing,
        effects,
        localStreamRef,
        screenStreamRef,
        mediaRef,
        setLocalStream,
        setScreenStream,
        applyMedia,
      }),
    [
      activeRef,
      canCapture,
      effects,
      localStreamRef,
      screenStreamRef,
      mediaRef,
      setLocalStream,
      setScreenStream,
      applyMedia,
      stateRef,
    ]
  );
  useEffect(() => {
    if (!microphoneEnabled) return;
    const recovery = new AbortController();
    const stopWatching = watchMicrophoneRecovery(
      document,
      microphone,
      (afterSystemMute) => {
        void controls
          .recoverMicrophone(resetPublisher, afterSystemMute, recovery.signal)
          .catch(() => {
            console.warn('Meet could not reacquire the interrupted microphone');
          });
      },
      () => {
        if (
          activeRef.current &&
          canCapture?.() !== false &&
          mediaRef.current.audioEnabled &&
          !localMediaLocks(stateRef.current).audio &&
          localStreamRef.current?.getAudioTracks()[0] === microphone
        )
          resetPublisher(true);
      }
    );
    return () => {
      recovery.abort();
      stopWatching();
    };
  }, [
    activeRef,
    canCapture,
    controls,
    localStreamRef,
    mediaRef,
    microphone,
    microphoneEnabled,
    resetPublisher,
    stateRef,
  ]);
  const { recoverMicrophone: _recoverMicrophone, ...callControls } = controls;
  return { ...callControls, microphoneMissing };
}

export function lockRoomMediaControls(
  localControls: ReturnType<typeof useLocalMediaControls>,
  stateRef: RefObject<CallState>,
  /** Fits the senders to what they send now. */
  refreshSenders: () => void
) {
  return {
    ...localControls,
    selectDevice: async (kind: 'audio' | 'video', id: string) => {
      if (!localMediaLocks(stateRef.current)[kind])
        await localControls.selectDevice(kind, id);
    },
    toggleCamera: async () => {
      if (!localMediaLocks(stateRef.current).video)
        await localControls.toggleCamera();
    },
    toggleMicrophone: async () => {
      if (!localMediaLocks(stateRef.current).audio)
        await localControls.toggleMicrophone();
    },
    unmuteMicrophone: async () => {
      if (!localMediaLocks(stateRef.current).audio)
        await localControls.unmuteMicrophone();
    },
    toggleScreenShare: async () => {
      if (!localMediaLocks(stateRef.current).screen)
        await localControls.toggleScreenShare();
    },
    switchScreenShare: async () => {
      if (localMediaLocks(stateRef.current).screen) return;
      await localControls.switchScreenShare();
      // The new picture may be taller than the plan allows to send.
      refreshSenders();
    },
  };
}
