'use client';

const CAPTURE_INVALIDATED = 'meet:room-capture-invalidated';

export function invalidateRoomCapture(meetingId: string, revision?: number) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(CAPTURE_INVALIDATED, { detail: { meetingId, revision } })
  );
}

export function onRoomCaptureInvalidated(
  meetingId: string,
  onInvalidate: (revision?: number) => void
) {
  const listener = (event: Event) => {
    if (event instanceof CustomEvent && event.detail?.meetingId === meetingId)
      onInvalidate(event.detail.revision);
  };
  window.addEventListener(CAPTURE_INVALIDATED, listener);
  return () => window.removeEventListener(CAPTURE_INVALIDATED, listener);
}
