import type { MeetMediaState } from '@tuturuuu/realtime/meet';
import { afterEach, expect, it, vi } from 'vitest';
import { CameraEffects } from './camera-effects';
import { createLocalMediaControls } from './local-media-controls';

afterEach(() => vi.unstubAllGlobals());

function recoveryFixture() {
  const ended = { kind: 'audio', readyState: 'ended', stop: vi.fn() };
  const replacement = {
    kind: 'audio',
    readyState: 'live',
    enabled: true,
    stop: vi.fn(),
  };
  const camera = { kind: 'video', readyState: 'live', stop: vi.fn() };
  type Track = typeof ended | typeof replacement | typeof camera;
  class Stream {
    constructor(private tracks: Track[] = []) {}
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks.filter((track) => track.kind === 'audio');
    }
    removeTrack(track: Track) {
      this.tracks = this.tracks.filter((entry) => entry !== track);
    }
  }
  let resolveCapture!: (stream: Stream) => void;
  const getUserMedia = vi.fn(
    () =>
      new Promise<Stream>((resolve) => {
        resolveCapture = resolve;
      })
  );
  const query = vi.fn(async () => ({ state: 'granted' }));
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia },
    permissions: { query },
  });
  const activeRef = { current: true };
  const mediaRef = {
    current: { audioEnabled: true, videoEnabled: true, screenEnabled: false },
  };
  const localStreamRef = {
    current: new Stream([ended, camera]) as unknown as MediaStream,
  };
  const setLocalStream = vi.fn();
  const applyMedia = vi.fn();
  const canRecoverMicrophone = vi.fn(() => true);
  const controls = createLocalMediaControls({
    activeRef,
    canRecoverMicrophone,
    effects: new CameraEffects(),
    localStreamRef,
    screenStreamRef: { current: null },
    mediaRef,
    setLocalStream,
    setScreenStream: vi.fn(),
    applyMedia,
  });
  return {
    activeRef,
    applyMedia,
    camera,
    canRecoverMicrophone,
    controls,
    ended,
    finishCapture: () => resolveCapture(new Stream([replacement])),
    getUserMedia,
    localStreamRef,
    mediaRef,
    query,
    replacement,
    setLocalStream,
  };
}

it('reacquires an ended microphone once and republishes with the existing camera', async () => {
  const f = recoveryFixture();
  const restartPublisher = vi.fn();
  const recovery = f.controls.recoverMicrophone(restartPublisher);
  await f.controls.recoverMicrophone(restartPublisher);
  await vi.waitFor(() => expect(f.getUserMedia).toHaveBeenCalledOnce());
  f.finishCapture();
  await recovery;
  expect(f.localStreamRef.current.getTracks()).toEqual([
    f.camera,
    f.replacement,
  ]);
  expect(f.ended.stop).toHaveBeenCalledOnce();
  expect(f.camera.stop).not.toHaveBeenCalled();
  expect(restartPublisher).toHaveBeenCalledBefore(f.applyMedia);
  expect(f.applyMedia).toHaveBeenCalledWith(
    f.mediaRef.current,
    f.localStreamRef.current
  );
});

it.each(['local mute', 'host lock', 'leave'])(
  'discards recovered capture when %s wins during device acquisition',
  async (action) => {
    const f = recoveryFixture();
    const restartPublisher = vi.fn();
    const recovery = f.controls.recoverMicrophone(restartPublisher);
    await vi.waitFor(() => expect(f.getUserMedia).toHaveBeenCalledOnce());
    const mute =
      action === 'local mute' ? f.controls.muteMicrophone() : undefined;
    if (action === 'host lock') f.canRecoverMicrophone.mockReturnValue(false);
    if (action === 'leave') f.activeRef.current = false;
    f.finishCapture();
    await recovery;
    await mute;
    expect(f.replacement.stop).toHaveBeenCalledOnce();
    expect(f.setLocalStream).not.toHaveBeenCalled();
    expect(restartPublisher).not.toHaveBeenCalled();
    expect(f.applyMedia.mock.calls.some(([media]) => media.audioEnabled)).toBe(
      false
    );
  }
);

it.each(['prompt', 'denied'])(
  'does not reopen the microphone when the permission state is %s',
  async (state) => {
    const f = recoveryFixture();
    f.query.mockResolvedValue({ state });
    await f.controls.recoverMicrophone(vi.fn());
    expect(f.getUserMedia).not.toHaveBeenCalled();
  }
);
it.each(['toggleMicrophone', 'toggleCamera', 'toggleScreenShare'] as const)(
  '%s stops a permission result that arrives after leaving',
  async (method) => {
    let resolve!: (stream: MediaStream) => void;
    const capture = new Promise<MediaStream>((done) => {
      resolve = done;
    });
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: () => capture,
        getDisplayMedia: () => capture,
      },
    });
    const activeRef = { current: true };
    const stop = vi.fn();
    const applyMedia = vi.fn();
    const controls = createLocalMediaControls({
      activeRef,
      effects: new CameraEffects(),
      localStreamRef: { current: null },
      screenStreamRef: { current: null },
      mediaRef: {
        current: {
          audioEnabled: false,
          videoEnabled: false,
          screenEnabled: false,
        },
      },
      setLocalStream: vi.fn(),
      setScreenStream: vi.fn(),
      applyMedia,
    });
    const pending = controls[method]();
    // Let the serialized microphone operation begin its permission request.
    await Promise.resolve();
    activeRef.current = false;
    const track = { stop };
    resolve({
      getTracks: () => [track],
      getVideoTracks: () => (method === 'toggleScreenShare' ? [track] : []),
    } as unknown as MediaStream);
    await pending;
    expect(stop).toHaveBeenCalledOnce();
    expect(applyMedia).not.toHaveBeenCalled();
  }
);

it('keeps a replacement microphone alive when publishing fails so recovery can retry', async () => {
  const oldTrack = { kind: 'audio', stop: vi.fn() };
  const newTrack = { kind: 'audio', stop: vi.fn() };
  class Stream {
    constructor(private tracks: unknown[]) {}
    getTracks() {
      return this.tracks;
    }
  }
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: vi.fn(async () => new Stream([newTrack])) },
  });
  const localStreamRef = {
    current: new Stream([oldTrack]) as unknown as MediaStream,
  };
  const controls = createLocalMediaControls({
    activeRef: { current: true },
    effects: new CameraEffects(),
    localStreamRef,
    screenStreamRef: { current: null },
    mediaRef: {
      current: {
        audioEnabled: true,
        videoEnabled: false,
        screenEnabled: false,
      },
    },
    setLocalStream: vi.fn(),
    setScreenStream: vi.fn(),
    applyMedia: vi.fn(async () => {
      throw new Error('temporary transport failure');
    }),
  });
  await expect(
    controls.selectDevice('audio', 'new-microphone')
  ).rejects.toThrow('temporary transport failure');
  expect(localStreamRef.current.getTracks()).toEqual([newTrack]);
  expect(oldTrack.stop).toHaveBeenCalledOnce();
  expect(newTrack.stop).not.toHaveBeenCalled();
  expect(controls.getSelectedDevices().audio).toBe('new-microphone');
});

it('applies a processing change to the replacement microphone after acquisition finishes', async () => {
  let resolve!: (stream: MediaStream) => void;
  const capture = new Promise<MediaStream>((done) => {
    resolve = done;
  });
  const replacement = {
    kind: 'audio',
    enabled: true,
    readyState: 'live',
    stop: vi.fn(),
    applyConstraints: vi.fn(async () => undefined),
  };
  class Stream {
    constructor(private tracks: (typeof replacement)[]) {}
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks;
    }
  }
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => capture } });
  const localStreamRef = { current: new Stream([]) as unknown as MediaStream };
  const controls = createLocalMediaControls({
    activeRef: { current: true },
    effects: new CameraEffects(),
    localStreamRef,
    screenStreamRef: { current: null },
    mediaRef: {
      current: {
        audioEnabled: true,
        videoEnabled: false,
        screenEnabled: false,
      },
    },
    setLocalStream: vi.fn(),
    setScreenStream: vi.fn(),
    applyMedia: vi.fn(async () => undefined),
  });
  const switching = controls.selectDevice('audio', 'new');
  const preferences = {
    echoCancellation: true,
    noiseSuppression: false,
    autoGainControl: false,
  };
  const processing = controls.setAudioProcessing(preferences);
  expect(replacement.applyConstraints).not.toHaveBeenCalled();
  resolve(new Stream([replacement]) as unknown as MediaStream);
  await Promise.all([switching, processing]);
  expect(replacement.applyConstraints).toHaveBeenCalledWith(preferences);
  expect(controls.getAudioProcessing()).toEqual(preferences);
});

it('classifies missing screen capture and allows another attempt', async () => {
  vi.stubGlobal('navigator', { mediaDevices: {} });
  const controls = createLocalMediaControls({
    activeRef: { current: true },
    effects: new CameraEffects(),
    localStreamRef: { current: null },
    screenStreamRef: { current: null },
    mediaRef: {
      current: {
        audioEnabled: false,
        videoEnabled: false,
        screenEnabled: false,
      },
    },
    setLocalStream: vi.fn(),
    setScreenStream: vi.fn(),
    applyMedia: vi.fn(),
  });
  await expect(controls.toggleScreenShare()).rejects.toMatchObject({
    name: 'NotSupportedError',
  });
  await expect(controls.toggleScreenShare()).rejects.toMatchObject({
    name: 'NotSupportedError',
  });
});

it('stops capture and clears sharing when screen publication fails', async () => {
  const stop = vi.fn();
  let renderedSharing = false;
  const video = { stop, addEventListener: vi.fn() };
  const display = {
    getTracks: () => [video],
    getVideoTracks: () => [video],
    getAudioTracks: () => [],
  } as unknown as MediaStream;
  vi.stubGlobal('navigator', {
    mediaDevices: { getDisplayMedia: vi.fn(async () => display) },
  });
  const screenStreamRef = { current: null as MediaStream | null };
  const mediaRef = {
    current: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  };
  const controls = createLocalMediaControls({
    activeRef: { current: true },
    effects: new CameraEffects(),
    localStreamRef: { current: null },
    screenStreamRef,
    mediaRef,
    setLocalStream: vi.fn(),
    setScreenStream: vi.fn(),
    applyMedia: vi.fn(async (next) => {
      mediaRef.current = next;
      renderedSharing = next.screenEnabled;
      if (next.screenEnabled) throw new Error('synthetic publication failure');
    }),
  });
  await expect(controls.toggleScreenShare()).rejects.toThrow(
    'synthetic publication failure'
  );
  expect(stop).toHaveBeenCalledOnce();
  expect(screenStreamRef.current).toBeNull();
  expect(mediaRef.current.screenEnabled).toBe(false);
  expect(renderedSharing).toBe(false);
});

function sharing(applyMedia: (next: MeetMediaState) => Promise<void>) {
  const stop = vi.fn();
  const track = { stop, addEventListener: vi.fn() };
  const display = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
    getAudioTracks: () => [],
  } as unknown as MediaStream;
  const getDisplayMedia = vi.fn(async () => display);
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } });
  const screenStreamRef = { current: null as MediaStream | null };
  const mediaRef = {
    current: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  };
  const setScreenStream = vi.fn();
  const controls = createLocalMediaControls({
    activeRef: { current: true },
    effects: new CameraEffects(),
    localStreamRef: { current: null },
    screenStreamRef,
    mediaRef,
    setLocalStream: vi.fn(),
    setScreenStream,
    applyMedia: vi.fn(async (next) => {
      mediaRef.current = next;
      await applyMedia(next);
    }),
  });
  return { controls, stop, getDisplayMedia, screenStreamRef, mediaRef };
}

it.each([false, true])(
  'ends capture before the room confirms Stop sharing (failure: %s)',
  async (fails) => {
    let settle!: () => void;
    const f = sharing((next) =>
      next.screenEnabled
        ? Promise.resolve()
        : new Promise<void>((resolve, reject) => {
            settle = fails
              ? () => reject(new Error('sfu_track_close_failed'))
              : resolve;
          })
    );
    await f.controls.toggleScreenShare();
    expect(f.screenStreamRef.current).not.toBeNull();

    const stopping = f.controls.toggleScreenShare();
    expect(f.stop).toHaveBeenCalledOnce();
    expect(f.screenStreamRef.current).toBeNull();
    settle();
    await expect(stopping).resolves.toBeUndefined();
    expect(f.mediaRef.current.screenEnabled).toBe(false);
  }
);

it.each([false, true])(
  'stops a share that is still being published (publication fails: %s)',
  async (fails) => {
    let settle!: () => void;
    const f = sharing((next) =>
      next.screenEnabled
        ? new Promise<void>((resolve, reject) => {
            settle = fails
              ? () => reject(new Error('signaling_closed'))
              : resolve;
          })
        : Promise.resolve()
    );
    const starting = f.controls.toggleScreenShare();
    await vi.waitFor(() => expect(f.mediaRef.current.screenEnabled).toBe(true));
    await f.controls.toggleScreenShare();
    expect(f.stop).toHaveBeenCalled();
    settle();
    await expect(starting).resolves.toBeUndefined();
    expect(f.screenStreamRef.current).toBeNull();
    expect(f.mediaRef.current.screenEnabled).toBe(false);
    expect(f.getDisplayMedia).toHaveBeenCalledOnce();
  }
);

it('marks an unplugged selected microphone offline and waits for an explicit default choice', async () => {
  const f = recoveryFixture();
  f.mediaRef.current.audioEnabled = false;
  await f.controls.selectDevice('audio', 'usb-mic');
  f.mediaRef.current.audioEnabled = true;
  f.getUserMedia.mockRejectedValueOnce(
    new DOMException('unplugged', 'NotFoundError')
  );
  const resetPublisher = vi.fn();
  await expect(
    f.controls.recoverMicrophone(resetPublisher)
  ).rejects.toMatchObject({
    name: 'NotFoundError',
  });
  expect(f.getUserMedia).toHaveBeenCalledTimes(1);
  expect(f.getUserMedia).toHaveBeenCalledWith(
    expect.objectContaining({
      audio: expect.objectContaining({ deviceId: { exact: 'usb-mic' } }),
    })
  );
  expect(f.applyMedia).toHaveBeenCalledWith(
    expect.objectContaining({ audioEnabled: false }),
    expect.anything()
  );
  expect(f.controls.getSelectedDevices().audio).toBe('usb-mic');
  expect(resetPublisher).not.toHaveBeenCalled();
});

it('does not request a default microphone while the host locks audio', async () => {
  const f = recoveryFixture();
  f.canRecoverMicrophone.mockReturnValue(false);
  await expect(f.controls.useDefaultMicrophone()).rejects.toMatchObject({
    name: 'NotAllowedError',
  });
  expect(f.getUserMedia).not.toHaveBeenCalled();
});

it('also enters offline recovery when a manual restart cannot find the selected microphone', async () => {
  const f = recoveryFixture();
  f.getUserMedia.mockRejectedValueOnce(
    new DOMException('unplugged', 'NotFoundError')
  );
  await expect(
    f.controls.selectDevice('audio', 'usb-mic')
  ).rejects.toMatchObject({ name: 'NotFoundError' });
  expect(f.applyMedia).toHaveBeenCalledWith(
    expect.objectContaining({ audioEnabled: false }),
    expect.anything()
  );
  expect(f.controls.getSelectedDevices().audio).toBe('usb-mic');
});
