import { afterEach, expect, it, vi } from 'vitest';
import { watchMicrophoneRecovery } from './microphone-recovery';

class Microphone extends EventTarget {
  readyState: MediaStreamTrackState = 'live';
  muted = false;
  enabled = true;
  updateMute(muted: boolean) {
    this.muted = muted;
    this.dispatchEvent(new Event(muted ? 'mute' : 'unmute'));
  }
}

function setup() {
  const microphone = new Microphone();
  const audioSession = Object.assign(new EventTarget(), { state: 'active' });
  const mediaDevices = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    defaultView: { navigator: { audioSession, mediaDevices } },
  });
  const reacquire = vi.fn();
  const republish = vi.fn();
  const dispose = watchMicrophoneRecovery(
    document as unknown as Document,
    microphone as unknown as MediaStreamTrack,
    reacquire,
    republish
  );
  return {
    audioSession,
    dispose,
    document,
    mediaDevices,
    microphone,
    reacquire,
    republish,
  };
}

afterEach(() => vi.useRealTimers());

it('reacquires an ended microphone in the foreground and cleans up its listeners', () => {
  const { microphone, reacquire, dispose, document } = setup();
  expect(reacquire).not.toHaveBeenCalled();
  microphone.readyState = 'ended';
  microphone.dispatchEvent(new Event('ended'));
  expect(reacquire).toHaveBeenCalledOnce();
  dispose();
  document.dispatchEvent(new Event('visibilitychange'));
  microphone.dispatchEvent(new Event('ended'));
  expect(reacquire).toHaveBeenCalledOnce();
});

it('waits for the foreground or a route change to recover an ended track', () => {
  const { microphone, reacquire, document, mediaDevices, dispose } = setup();
  document.visibilityState = 'hidden';
  microphone.readyState = 'ended';
  microphone.dispatchEvent(new Event('ended'));
  document.dispatchEvent(new Event('resume'));
  expect(reacquire).not.toHaveBeenCalled();
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  expect(reacquire).toHaveBeenCalledOnce();
  mediaDevices.dispatchEvent(new Event('devicechange'));
  expect(reacquire).toHaveBeenCalledTimes(2);
  dispose();
});

it('defers capture while the OS holds audio focus', () => {
  const { audioSession, microphone, reacquire, dispose } = setup();
  audioSession.state = 'interrupted';
  audioSession.dispatchEvent(new Event('statechange'));
  microphone.readyState = 'ended';
  microphone.dispatchEvent(new Event('ended'));
  expect(reacquire).not.toHaveBeenCalled();
  audioSession.state = 'active';
  audioSession.dispatchEvent(new Event('statechange'));
  expect(reacquire).toHaveBeenCalledOnce();
  dispose();
});

it('reacquires a microphone muted by an OS interruption after a native recovery grace', () => {
  vi.useFakeTimers();
  const { audioSession, microphone, reacquire, dispose } = setup();
  audioSession.state = 'interrupted';
  audioSession.dispatchEvent(new Event('statechange'));
  microphone.updateMute(true);
  vi.advanceTimersByTime(5000);
  expect(reacquire).not.toHaveBeenCalled();
  audioSession.state = 'active';
  audioSession.dispatchEvent(new Event('statechange'));
  vi.advanceTimersByTime(500);
  expect(reacquire).not.toHaveBeenCalled();
  vi.advanceTimersByTime(500);
  expect(reacquire).toHaveBeenCalledExactlyOnceWith(true);
  dispose();
});

it('leaves a microphone muted before an OS interruption under browser control', () => {
  vi.useFakeTimers();
  const { audioSession, microphone, reacquire, dispose } = setup();
  microphone.updateMute(true);
  audioSession.state = 'interrupted';
  audioSession.dispatchEvent(new Event('statechange'));
  audioSession.state = 'active';
  audioSession.dispatchEvent(new Event('statechange'));
  vi.advanceTimersByTime(5000);
  expect(reacquire).not.toHaveBeenCalled();
  dispose();
});

it('waits for a live microphone to unmute and republishes after the SFU idle window', () => {
  vi.useFakeTimers();
  const { microphone, reacquire, republish, document, dispose } = setup();
  microphone.updateMute(true);
  vi.advanceTimersByTime(1000);
  microphone.updateMute(false);
  expect(republish).not.toHaveBeenCalled();
  microphone.updateMute(true);
  vi.advanceTimersByTime(30_000);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(reacquire).not.toHaveBeenCalled();
  expect(republish).not.toHaveBeenCalled();
  microphone.updateMute(false);
  expect(republish).toHaveBeenCalledOnce();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(republish).toHaveBeenCalledOnce();
  dispose();
});
