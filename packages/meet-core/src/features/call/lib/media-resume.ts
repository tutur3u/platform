type AudioSession = EventTarget & { readonly state: string };
type MediaNavigator = Navigator & {
  readonly audioSession?: AudioSession;
  readonly connection?: EventTarget;
};

export function mediaNavigator(document: Document | undefined) {
  const navigator: MediaNavigator | undefined =
    document?.defaultView?.navigator;
  return navigator;
}

/** Chrome can resume a frozen page before it becomes visible. */
export function watchMediaResume(
  document: Document | undefined,
  onResume: (afterAudioInterruption: boolean) => void,
  includeDeviceChanges = false
) {
  if (!document) return () => {};
  const navigator = mediaNavigator(document);
  const audioSession = navigator?.audioSession;
  const devices = includeDeviceChanges ? navigator?.mediaDevices : undefined;
  let interrupted = audioSession?.state === 'interrupted';
  let pendingAudioResume = false;
  const resume = () => {
    if (
      document.visibilityState === 'visible' &&
      audioSession?.state !== 'interrupted'
    ) {
      const afterAudioInterruption = pendingAudioResume;
      pendingAudioResume = false;
      onResume(afterAudioInterruption);
    }
  };
  const audioStateChanged = () => {
    const wasInterrupted = interrupted;
    interrupted = audioSession?.state === 'interrupted';
    if (wasInterrupted && !interrupted) {
      pendingAudioResume = true;
      resume();
    }
  };
  document.addEventListener('visibilitychange', resume);
  document.addEventListener('resume', resume);
  audioSession?.addEventListener('statechange', audioStateChanged);
  devices?.addEventListener?.('devicechange', resume);
  return () => {
    document.removeEventListener('visibilitychange', resume);
    document.removeEventListener('resume', resume);
    audioSession?.removeEventListener('statechange', audioStateChanged);
    devices?.removeEventListener?.('devicechange', resume);
  };
}
