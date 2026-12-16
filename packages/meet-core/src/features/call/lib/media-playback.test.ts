import { describe, expect, it, vi } from 'vitest';
import { attachMediaPlayback } from './media-playback';

function fixture() {
  const audioSession = Object.assign(new EventTarget(), { state: 'active' });
  const mediaDevices = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    defaultView: { navigator: { audioSession, mediaDevices } },
  });
  const play = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const element = Object.assign(new EventTarget(), {
    srcObject: null,
    ownerDocument: document,
    paused: true,
    play,
  }) as unknown as HTMLMediaElement;
  const stream = {} as MediaStream;
  return { audioSession, document, element, mediaDevices, play, stream };
}

describe('media playback recovery', () => {
  it('retries when a remote track starts delivering media', async () => {
    const { element, play } = fixture();
    const track = new EventTarget();
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    play.mockRejectedValueOnce(new DOMException('Not ready', 'AbortError'));
    const cleanup = attachMediaPlayback(element, stream, vi.fn());
    await Promise.resolve();
    track.dispatchEvent(new Event('unmute'));
    expect(play).toHaveBeenCalledTimes(2);
    cleanup();
    track.dispatchEvent(new Event('unmute'));
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('exposes blocked audio and retries after user interaction', async () => {
    const { document, element, play, stream } = fixture();
    play.mockRejectedValueOnce(
      new DOMException('Requires activation', 'NotAllowedError')
    );
    const onBlocked = vi.fn();
    const cleanup = attachMediaPlayback(element, stream, onBlocked);
    await Promise.resolve();
    expect(onBlocked).toHaveBeenLastCalledWith(true);
    document.dispatchEvent(
      Object.assign(new Event('pointerdown'), { pointerType: 'mouse' })
    );
    await Promise.resolve();
    expect(play).toHaveBeenCalledTimes(2);
    expect(onBlocked).toHaveBeenLastCalledWith(false);
    cleanup();
    document.dispatchEvent(new Event('keydown'));
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('retries only when a touch gesture reaches activation on release', async () => {
    const { document, element, play, stream } = fixture();
    play.mockRejectedValueOnce(
      new DOMException('Requires tap', 'NotAllowedError')
    );
    const onBlocked = vi.fn();
    const cleanup = attachMediaPlayback(element, stream, onBlocked);
    await Promise.resolve();
    document.dispatchEvent(
      Object.assign(new Event('pointerdown'), { pointerType: 'touch' })
    );
    expect(onBlocked).toHaveBeenLastCalledWith(true);
    expect(play).toHaveBeenCalledTimes(1);
    document.dispatchEvent(
      Object.assign(new Event('pointerup'), { pointerType: 'touch' })
    );
    await Promise.resolve();
    expect(play).toHaveBeenCalledTimes(2);
    expect(onBlocked).toHaveBeenLastCalledWith(false);
    cleanup();
  });

  it('restarts paused audio after foregrounding or an OS audio interruption', () => {
    const { audioSession, document, element, play, stream } = fixture();
    const cleanup = attachMediaPlayback(element, stream, vi.fn());
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play).toHaveBeenCalledTimes(1);
    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play).toHaveBeenCalledTimes(2);
    audioSession.state = 'interrupted';
    audioSession.dispatchEvent(new Event('statechange'));
    expect(play).toHaveBeenCalledTimes(2);
    audioSession.state = 'active';
    audioSession.dispatchEvent(new Event('statechange'));
    expect(play).toHaveBeenCalledTimes(3);
    cleanup();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play).toHaveBeenCalledTimes(3);
  });

  it('does not start sound while hidden and retries on an audio device change', () => {
    const { document, element, mediaDevices, play, stream } = fixture();
    const cleanup = attachMediaPlayback(element, stream, vi.fn());
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('resume'));
    mediaDevices.dispatchEvent(new Event('devicechange'));
    expect(play).toHaveBeenCalledTimes(1);
    document.visibilityState = 'visible';
    mediaDevices.dispatchEvent(new Event('devicechange'));
    expect(play).toHaveBeenCalledTimes(2);
    cleanup();
    mediaDevices.dispatchEvent(new Event('devicechange'));
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('does not report stale playback rejection after cleanup', async () => {
    const { element, play, stream } = fixture();
    play.mockRejectedValueOnce(
      new DOMException('Requires activation', 'NotAllowedError')
    );
    const onBlocked = vi.fn();
    const cleanup = attachMediaPlayback(element, stream, onBlocked);
    cleanup();
    await Promise.resolve();
    expect(onBlocked.mock.calls).toEqual([[false]]);
  });

  it('clears a removed stream without attempting playback', () => {
    const { element, play, stream } = fixture();
    element.srcObject = stream;
    const onBlocked = vi.fn();
    const cleanup = attachMediaPlayback(element, null, onBlocked);
    expect(onBlocked).toHaveBeenCalledWith(false);
    expect(element.srcObject).toBeNull();
    expect(play).not.toHaveBeenCalled();
    cleanup();
  });
});

it('retries interrupted playback when the replacement stream becomes ready', async () => {
  const { element, play, stream } = fixture();
  play.mockRejectedValueOnce(new DOMException('Replaced stream', 'AbortError'));
  const cleanup = attachMediaPlayback(element, stream, vi.fn());
  await Promise.resolve();
  element.dispatchEvent(new Event('loadedmetadata'));
  expect(play).toHaveBeenCalledTimes(2);
  cleanup();
  element.dispatchEvent(new Event('canplay'));
  expect(play).toHaveBeenCalledTimes(2);
});
