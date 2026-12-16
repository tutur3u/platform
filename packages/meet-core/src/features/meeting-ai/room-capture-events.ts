'use client';

const CAPTURE_INVALIDATED = 'meet:room-capture-invalidated';
const SESSION_CHANGED = 'meet:transcript-session-changed';

export function changeRoomTranscript(
  meetingId: string,
  sessionId: string,
  active: boolean
) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(SESSION_CHANGED, {
      detail: { meetingId, sessionId, active },
    })
  );
}

export function onRoomTranscriptChanged(
  meetingId: string,
  onChange: (sessionId: string, active: boolean) => void
) {
  const listener = (event: Event) => {
    if (event instanceof CustomEvent && event.detail?.meetingId === meetingId)
      onChange(event.detail.sessionId, event.detail.active);
  };
  window.addEventListener(SESSION_CHANGED, listener);
  return () => window.removeEventListener(SESSION_CHANGED, listener);
}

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
