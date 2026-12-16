import { watchMediaResume } from './media-resume';

/** Recover remote playback after an interruption or a browser gesture gate. */
export function attachMediaPlayback(
  element: HTMLMediaElement,
  stream: MediaStream | null,
  onBlocked: (blocked: boolean) => void
) {
  let active = true;
  let attempt = 0;
  onBlocked(false);
  if (element.srcObject !== stream) element.srcObject = stream;
  const play = () => {
    if (!active || !stream) return;
    const current = ++attempt;
    void element.play().then(
      () => {
        if (active && attempt === current) onBlocked(false);
      },
      (error: unknown) => {
        if (
          active &&
          attempt === current &&
          error instanceof Error &&
          error.name === 'NotAllowedError'
        )
          onBlocked(true);
      }
    );
  };
  const document = element.ownerDocument;
  const mouseDown = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') play();
  };
  const pointerUp = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') play();
  };
  const stopWatching = watchMediaResume(
    document,
    () => {
      if (element.paused) play();
    },
    true
  );
  document.addEventListener('pointerdown', mouseDown);
  document.addEventListener('pointerup', pointerUp);
  document.addEventListener('keydown', play);
  element.addEventListener('loadedmetadata', play);
  element.addEventListener('canplay', play);
  // A remote track is muted until the first media arrives, which can be after
  // the first play() settled; retrying then covers a hidden page as well.
  const tracks = stream?.getTracks?.() ?? [];
  for (const track of tracks) track.addEventListener('unmute', play);
  play();
  return () => {
    active = false;
    stopWatching();
    element.removeEventListener('loadedmetadata', play);
    element.removeEventListener('canplay', play);
    for (const track of tracks) track.removeEventListener('unmute', play);
    document.removeEventListener('pointerdown', mouseDown);
    document.removeEventListener('pointerup', pointerUp);
    document.removeEventListener('keydown', play);
  };
}
