import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closeMediaPeer,
  scheduleTurnRenewal,
  watchPeerRecovery,
} from './peer-recovery';

class Peer extends EventTarget {
  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState: RTCIceConnectionState = 'new';
  change(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.dispatchEvent(new Event('connectionstatechange'));
  }
  changeIce(state: RTCIceConnectionState) {
    this.iceConnectionState = state;
    this.dispatchEvent(new Event('iceconnectionstatechange'));
  }
  close() {
    this.connectionState = 'closed';
  }
}

describe('media connection recovery', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('renews relay credentials only while the peer and longer room are live', () => {
    const recover = vi.fn();
    const expiresAt = Date.now() + 86400_000;
    const activePeer = new Peer();
    const closedPeer = new Peer();
    const shortRoomPeer = new Peer();
    const roomExpiresAt = () => new Date(expiresAt + 3600_000).toISOString();
    for (const peer of [activePeer, closedPeer, shortRoomPeer])
      scheduleTurnRenewal({
        peer,
        turnExpiresAt: expiresAt,
        roomExpiresAt:
          peer === shortRoomPeer
            ? () => new Date(expiresAt - 1000).toISOString()
            : roomExpiresAt,
        recover,
      });
    closeMediaPeer(closedPeer);
    vi.advanceTimersByTime(86400_000 - 5 * 60_000 - 1);
    expect(recover).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(recover).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(86400_000);
    expect(recover).toHaveBeenCalledOnce();
  });

  it('recovers a failed media peer even when signaling remains connected', () => {
    const peer = new Peer();
    const recover = vi.fn();
    watchPeerRecovery(
      peer as unknown as RTCPeerConnection,
      () => true,
      recover
    );
    peer.change('failed');
    vi.advanceTimersByTime(1000);
    expect(recover).toHaveBeenCalledTimes(1);
    peer.change('failed');
    vi.advanceTimersByTime(20_000);
    expect(recover).toHaveBeenCalledTimes(1);
  });

  it('allows transient disconnection to recover without replacing the peer', () => {
    const peer = new Peer();
    const recover = vi.fn();
    watchPeerRecovery(
      peer as unknown as RTCPeerConnection,
      () => true,
      recover
    );
    peer.change('disconnected');
    vi.advanceTimersByTime(9000);
    peer.change('connected');
    vi.advanceTimersByTime(20_000);
    expect(recover).not.toHaveBeenCalled();
    peer.change('disconnected');
    vi.advanceTimersByTime(10_000);
    expect(recover).toHaveBeenCalledTimes(1);
  });

  it('recovers failed ICE while the aggregate connection still says connected', () => {
    const peer = new Peer();
    const recover = vi.fn();
    peer.change('connected');
    watchPeerRecovery(peer, () => true, recover);
    peer.changeIce('failed');
    vi.advanceTimersByTime(1000);
    expect(recover).toHaveBeenCalledOnce();
  });

  it('rechecks both directions when a frozen page misses an ICE state event', () => {
    const document = Object.assign(new EventTarget(), {
      visibilityState: 'hidden',
    });
    const publisher = new Peer();
    const subscriber = new Peer();
    const replacePublisher = vi.fn();
    const replaceSubscriber = vi.fn();
    for (const [peer, recover] of [
      [publisher, replacePublisher],
      [subscriber, replaceSubscriber],
    ] as const) {
      peer.connectionState = 'connected';
      watchPeerRecovery(
        peer,
        () => true,
        recover,
        document as unknown as Document
      );
      peer.iceConnectionState = 'failed';
    }
    document.dispatchEvent(new Event('resume'));
    vi.advanceTimersByTime(1000);
    expect(replacePublisher).not.toHaveBeenCalled();
    expect(replaceSubscriber).not.toHaveBeenCalled();
    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(1000);
    expect(replacePublisher).toHaveBeenCalledOnce();
    expect(replaceSubscriber).toHaveBeenCalledOnce();
  });

  it('checks ICE after a network change while the browser stays online', () => {
    const connection = new EventTarget();
    const document = Object.assign(new EventTarget(), {
      defaultView: Object.assign(new EventTarget(), {
        navigator: { connection },
      }),
    });
    const peer = new Peer();
    const recover = vi.fn();
    peer.connectionState = 'connected';
    peer.iceConnectionState = 'connected';
    watchPeerRecovery(
      peer,
      () => true,
      recover,
      document as unknown as Document
    );
    connection.dispatchEvent(new Event('change'));
    vi.advanceTimersByTime(20_000);
    expect(recover).not.toHaveBeenCalled();
    peer.iceConnectionState = 'disconnected';
    connection.dispatchEvent(new Event('change'));
    vi.advanceTimersByTime(10_000);
    expect(recover).toHaveBeenCalledOnce();
  });

  it('removes page and network observers when a connected peer is explicitly closed', () => {
    const connection = new EventTarget();
    const document = Object.assign(new EventTarget(), {
      visibilityState: 'visible',
      defaultView: Object.assign(new EventTarget(), {
        navigator: { connection },
      }),
    });
    const removePageListener = vi.spyOn(document, 'removeEventListener');
    const removeNetworkListener = vi.spyOn(connection, 'removeEventListener');
    const peer = new Peer();
    watchPeerRecovery(
      peer,
      () => true,
      vi.fn(),
      document as unknown as Document
    );
    closeMediaPeer(peer);
    expect(peer.connectionState).toBe('closed');
    expect(removePageListener).toHaveBeenCalledWith(
      'resume',
      expect.any(Function)
    );
    expect(removeNetworkListener).toHaveBeenCalledWith(
      'change',
      expect.any(Function)
    );
  });

  it('rebuilds a connection whose handshake never completes', () => {
    const peer = new Peer();
    const recover = vi.fn();
    watchPeerRecovery(
      peer as unknown as RTCPeerConnection,
      () => true,
      recover
    );
    peer.change('connecting');
    vi.advanceTimersByTime(20_000);
    expect(recover).toHaveBeenCalledTimes(1);
  });

  it('does not let an obsolete or closed peer reset its replacement', () => {
    const peer = new Peer();
    const recover = vi.fn();
    const removeListener = vi.spyOn(peer, 'removeEventListener');
    let current = true;
    watchPeerRecovery(
      peer as unknown as RTCPeerConnection,
      () => current,
      recover
    );
    peer.change('failed');
    current = false;
    vi.advanceTimersByTime(1000);
    expect(recover).not.toHaveBeenCalled();
    expect(removeListener).toHaveBeenCalledWith(
      'connectionstatechange',
      expect.any(Function)
    );
    current = true;
    peer.change('disconnected');
    peer.change('closed');
    vi.advanceTimersByTime(20_000);
    expect(recover).not.toHaveBeenCalled();
  });
});
