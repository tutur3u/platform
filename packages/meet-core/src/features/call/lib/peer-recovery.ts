import { mediaNavigator, watchMediaResume } from './media-resume';

type MediaPeer = EventTarget &
  Pick<RTCPeerConnection, 'connectionState' | 'iceConnectionState'>;
const turnRenewals = new WeakMap<MediaPeer, ReturnType<typeof setTimeout>>();
const recoveryListeners = new WeakMap<MediaPeer, () => void>();

/** Explicitly detach page and network listeners before closing a peer. */
export function closeMediaPeer(
  peer: (MediaPeer & Pick<RTCPeerConnection, 'close'>) | null
) {
  if (!peer) return;
  recoveryListeners.get(peer)?.();
  clearTimeout(turnRenewals.get(peer));
  turnRenewals.delete(peer);
  peer.close();
}

/** Reuse peer recovery for an active room that outlives its relay credentials. */
export function scheduleTurnRenewal({
  peer,
  turnExpiresAt,
  roomExpiresAt,
  recover,
}: {
  peer: MediaPeer;
  turnExpiresAt: number;
  roomExpiresAt: () => string | undefined;
  recover: () => void;
}) {
  clearTimeout(turnRenewals.get(peer));
  const roomDeadline = () => Date.parse(roomExpiresAt() ?? '');
  if (!Number.isFinite(turnExpiresAt) || !(roomDeadline() > turnExpiresAt))
    return;
  turnRenewals.set(
    peer,
    setTimeout(
      () => {
        turnRenewals.delete(peer);
        if (Date.now() < roomDeadline() && recoveryState(peer) !== 'closed')
          recover();
      },
      Math.max(0, turnExpiresAt - Date.now() - 5 * 60_000)
    )
  );
}

function recoveryState(peer: MediaPeer): RTCPeerConnectionState {
  const { connectionState, iceConnectionState } = peer;
  if (connectionState === 'closed' || iceConnectionState === 'closed')
    return 'closed';
  if (connectionState === 'failed' || iceConnectionState === 'failed')
    return 'failed';
  if (
    connectionState === 'disconnected' ||
    iceConnectionState === 'disconnected'
  )
    return 'disconnected';
  if (iceConnectionState === 'checking') return 'connecting';
  return connectionState;
}

/** Start fresh ICE on a replacement SFU session while keeping room signaling. */
export function watchPeerRecovery(
  pc: MediaPeer,
  isCurrent: () => boolean,
  recover: () => void,
  ownerDocument = globalThis.document
) {
  recoveryListeners.get(pc)?.();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scheduledState: RTCPeerConnectionState | undefined;
  const window = ownerDocument?.defaultView;
  const network = mediaNavigator(ownerDocument)?.connection;
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
    scheduledState = undefined;
  };
  const check = () => {
    const state = recoveryState(pc);
    if (state === 'closed' || !isCurrent()) {
      stop();
      return;
    }
    if (state === 'connected' || state === 'new') {
      clear();
      return;
    }
    if (scheduledState === state) return;
    clear();
    scheduledState = state;
    timer = setTimeout(
      () => {
        if (!isCurrent()) {
          stop();
          return;
        }
        if (recoveryState(pc) !== state) {
          check();
          return;
        }
        stop();
        recover();
      },
      state === 'failed' ? 1000 : state === 'disconnected' ? 10_000 : 20_000
    );
  };
  const stopWatching = watchMediaResume(ownerDocument, check);
  const stop = () => {
    clear();
    stopWatching();
    recoveryListeners.delete(pc);
    pc.removeEventListener('connectionstatechange', check);
    pc.removeEventListener('iceconnectionstatechange', check);
    window?.removeEventListener('online', check);
    network?.removeEventListener('change', check);
  };
  recoveryListeners.set(pc, stop);
  pc.addEventListener('connectionstatechange', check);
  pc.addEventListener('iceconnectionstatechange', check);
  window?.addEventListener('online', check);
  network?.addEventListener('change', check);
  check();
}
