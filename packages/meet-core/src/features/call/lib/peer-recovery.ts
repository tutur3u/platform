import { mediaNavigator, watchMediaResume } from './media-resume';

type MediaPeer = EventTarget &
  Pick<RTCPeerConnection, 'connectionState' | 'iceConnectionState'>;
const recoveryListeners = new WeakMap<MediaPeer, () => void>();

/** Explicitly detach page and network listeners before closing a peer. */
export function closeMediaPeer(
  peer: (MediaPeer & Pick<RTCPeerConnection, 'close'>) | null
) {
  if (!peer) return;
  recoveryListeners.get(peer)?.();
  peer.close();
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
