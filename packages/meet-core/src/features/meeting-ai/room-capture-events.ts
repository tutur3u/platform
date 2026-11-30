'use client';

const CAPTURE_INVALIDATED = 'meet:room-capture-invalidated';

export function invalidateRoomCapture(meetingId: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(CAPTURE_INVALIDATED, { detail: meetingId })
  );
}

export function onRoomCaptureInvalidated(
  meetingId: string,
  onInvalidate: () => void
) {
  const listener = (event: Event) => {
    if (event instanceof CustomEvent && event.detail === meetingId)
      onInvalidate();
  };
  window.addEventListener(CAPTURE_INVALIDATED, listener);
  return () => window.removeEventListener(CAPTURE_INVALIDATED, listener);
}
