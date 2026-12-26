// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import { microphonePress, useCallMediaActions } from './call-media-actions';
import { useMeetRoom } from './use-meet-room';

type Request = {
  tracks?: { kind?: string; mid?: string; trackName: string }[];
  type: string;
};

const mock = vi.hoisted(() => ({
  receive: (_message: unknown) => {},
  request: vi.fn(),
  send: vi.fn(),
  hangUp: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  createMeetCallRealtimeToken: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/features/live-assistant/room-audio', () => ({
  deliverRoomAssistantAudio: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { dismiss: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../lib/signaling', () => ({
  MeetSignaling: class {
    constructor(options: { onMessage: (message: unknown) => void }) {
      mock.receive = options.onMessage;
    }
    connect() {}
    close = mock.hangUp;
    send = mock.send;
    request = mock.request;
  },
}));

class Track extends EventTarget {
  contentHint = '';
  enabled = true;
  muted = false;
  readyState = 'live';
  constructor(readonly kind: 'audio' | 'video' = 'video') {
    super();
  }
  getSettings = () => ({ height: 720, width: 1280 });
  stop = vi.fn(() => {
    this.readyState = 'ended';
  });
}

class Peer extends EventTarget {
  connectionState = 'new';
  iceConnectionState = 'new';
  remoteDescription: unknown = null;
  transceivers: { mid: string | null; sender: object }[] = [];
  addTransceiver(track: Track) {
    const sender = {
      getParameters: () => ({ encodings: [{}] }),
      replaceTrack: async (next: Track | null): Promise<void> => {
        sender.track = next;
      },
      setParameters: async () => {},
      track: track as Track | null,
    };
    const transceiver = { mid: null, sender };
    this.transceivers.push(transceiver);
    return transceiver;
  }
  close() {
    this.connectionState = 'closed';
  }
  createOffer = async () => ({ sdp: 'offer', type: 'offer' });
  getConfiguration = () => ({});
  getStats = async () => new Map();
  getTransceivers = () => this.transceivers;
  setConfiguration() {}
  async setLocalDescription() {
    for (const [index, entry] of this.transceivers.entries())
      entry.mid = String(index);
  }
  async setRemoteDescription(description: unknown) {
    this.remoteDescription = description;
    this.connectionState = 'connected';
    this.dispatchEvent(new Event('connectionstatechange'));
  }
}

const getDisplayMedia = vi.fn();
const getUserMedia = vi.fn();

class Stream {
  constructor(private readonly tracks: Track[] = []) {}
  getTracks = () => this.tracks;
  getAudioTracks = () => this.tracks.filter(({ kind }) => kind === 'audio');
  getVideoTracks = () => this.tracks.filter(({ kind }) => kind === 'video');
}

/** A shared window without sound: one video track and nothing else. */
function sharedWindow() {
  const track = new Track();
  return { stream: new Stream([track]) as unknown as MediaStream, track };
}

function requests(type: string) {
  return mock.request.mock.calls
    .map(([message]) => message as Request)
    .filter((message) => message.type === type);
}

function shownToOthers() {
  return mock.send.mock.calls
    .map(([message]) => message)
    .filter((message) => message.type === 'presence.update')
    .at(-1)?.media.screenEnabled;
}

const idle = { audioEnabled: false, screenEnabled: false, videoEnabled: false };

/** One person in a call with one other, everything off. */
function call() {
  const hook = renderHook(() =>
    useMeetRoom({
      meetingId: 'test',
      realtimeUrl: 'ws://test',
      token: 'test',
      wsId: 'test',
    })
  );
  for (const message of [
    {
      admission: 'admitted',
      role: 'host',
      stage: INITIAL_CALL_STATE.stage,
      type: 'ready',
      userId: 'self',
    },
    { settings: { shareNotes: false }, type: 'room.settings' },
    {
      presence: [
        { displayName: 'Self', media: idle, userId: 'self' },
        { displayName: 'Other', media: idle, userId: 'other' },
      ],
      roomId: 'room',
      type: 'presence',
    },
  ])
    act(() => mock.receive(message));
  return hook;
}

async function sharing() {
  const shared = sharedWindow();
  getDisplayMedia.mockResolvedValueOnce(shared.stream);
  const hook = call();
  await act(() => hook.result.current.toggleScreenShare());
  expect(hook.result.current.media.screenEnabled).toBe(true);
  return { hook, ...shared };
}

beforeEach(() => {
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal('RTCPeerConnection', Peer);
  vi.stubGlobal('navigator', {
    mediaDevices: { getDisplayMedia, getUserMedia },
  });
  mock.request.mockImplementation(async ({ type }: Request) => {
    if (type === 'sfu.session.create') return { sessionId: 'session' };
    if (type === 'sfu.tracks.publish')
      return { sessionDescription: { sdp: '', type: 'answer' } };
    return {};
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('shares a window that has only a video track', async () => {
  const { hook, stream, track } = await sharing();
  expect(requests('sfu.tracks.publish')).toHaveLength(1);
  expect(requests('sfu.tracks.publish')[0]?.tracks).toEqual([
    { kind: 'screen', location: 'local', mid: '0', trackName: 'self-screen' },
  ]);
  expect(hook.result.current.screenStream).toBe(stream);
  expect(shownToOthers()).toBe(true);
  expect(track.stop).not.toHaveBeenCalled();
  expect(getUserMedia).not.toHaveBeenCalled();
});

it('stays in the call when the picker is cancelled and can share afterwards', async () => {
  getDisplayMedia.mockRejectedValueOnce(
    new DOMException('Denied', 'NotAllowedError')
  );
  const hook = call();
  await act(() =>
    expect(hook.result.current.toggleScreenShare()).rejects.toMatchObject({
      name: 'NotAllowedError',
    })
  );
  expect(hook.result.current.media).toEqual(idle);
  expect(hook.result.current.screenStream).toBeNull();
  expect(hook.result.current.state.admission).toBe('admitted');
  expect(mock.hangUp).not.toHaveBeenCalled();
  expect(requests('sfu.tracks.publish')).toEqual([]);

  getDisplayMedia.mockResolvedValueOnce(sharedWindow().stream);
  await act(() => hook.result.current.toggleScreenShare());
  expect(hook.result.current.media.screenEnabled).toBe(true);
});

it.each([false, true])(
  'reports a share that could not start, unless it was stopped (stopped: %s)',
  async (stopped) => {
    const { stream, track } = sharedWindow();
    getDisplayMedia.mockResolvedValueOnce(stream);
    let fail!: () => void;
    const publishing = new Promise((_, reject) => {
      fail = () => reject(new Error('publish_failed'));
    });
    mock.request.mockImplementation(async ({ type }: Request) => {
      if (type === 'sfu.session.create') return { sessionId: 'session' };
      return type === 'sfu.tracks.publish' ? publishing : {};
    });
    const hook = call();
    let outcome!: Promise<string>;
    await act(async () => {
      outcome = hook.result.current.toggleScreenShare().then(
        () => 'quiet',
        (error: Error) => error.message
      );
    });
    await waitFor(() => expect(requests('sfu.tracks.publish')).toHaveLength(1));
    if (stopped)
      await act(async () => {
        void hook.result.current.toggleScreenShare();
      });
    await act(async () => {
      fail();
      await outcome;
    });
    expect(await outcome).toBe(stopped ? 'quiet' : 'publish_failed');
    expect(track.readyState).toBe('ended');
    expect(hook.result.current.media.screenEnabled).toBe(false);
    expect(hook.result.current.screenStream).toBeNull();
    expect(shownToOthers()).toBe(false);
  }
);

it.each(['button', 'system'])(
  'ends the share and stays in the call after Stop (%s)',
  async (from) => {
    const { hook, track } = await sharing();
    await act(async () => {
      if (from === 'button') await hook.result.current.toggleScreenShare();
      else {
        // The browser's own bar or the operating system ended the capture.
        track.readyState = 'ended';
        track.dispatchEvent(new Event('ended'));
      }
    });
    await waitFor(() => expect(requests('sfu.tracks.close')).toHaveLength(1));
    expect(requests('sfu.tracks.close')[0]?.tracks).toEqual([
      expect.objectContaining({ kind: 'screen', trackName: 'self-screen' }),
    ]);
    expect(track.stop).toHaveBeenCalled();
    expect(hook.result.current.media.screenEnabled).toBe(false);
    expect(hook.result.current.screenStream).toBeNull();
    expect(shownToOthers()).toBe(false);
    expect(hook.result.current.state.admission).toBe('admitted');
    expect(mock.hangUp).not.toHaveBeenCalled();
  }
);

it.each(['leave', 'close'])(
  'ends the share when the call ends (%s)',
  async (how) => {
    const { hook, track } = await sharing();
    act(() => (how === 'leave' ? hook.result.current.leave() : hook.unmount()));
    expect(track.stop).toHaveBeenCalled();
    expect(mock.hangUp).toHaveBeenCalled();
  }
);

/** Every request to the room waits forever from here on. */
function loseConnection() {
  mock.request.mockImplementation(() => new Promise(() => {}));
}

it('ends every capture at once and opens none again, without the connection', async () => {
  const microphone = new Track('audio');
  const camera = new Track('video');
  getUserMedia.mockImplementation(
    async (wanted: MediaStreamConstraints) =>
      new Stream([wanted.audio ? microphone : camera])
  );
  const { hook, track } = await sharing();
  await act(() => hook.result.current.toggleMicrophone());
  await act(() => hook.result.current.toggleCamera());
  const captures = [microphone, camera, track];
  expect(captures.map(({ readyState }) => readyState)).toEqual(
    captures.map(() => 'live')
  );

  loseConnection();
  hook.result.current.endCapture();
  expect(captures.map(({ readyState }) => readyState)).toEqual(
    captures.map(() => 'ended')
  );
  // The room stays connected, so the transcript can still be finished.
  expect(mock.hangUp).not.toHaveBeenCalled();
  getUserMedia.mockClear();
  getDisplayMedia.mockClear();
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await hook.result.current.unmuteMicrophone();
  });
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(getDisplayMedia).not.toHaveBeenCalled();
});

it.each(['microphone', 'camera'] as const)(
  'turns the %s off while turning it on still waits for the connection',
  async (device) => {
    const track = new Track(device === 'camera' ? 'video' : 'audio');
    getUserMedia.mockImplementation(async () => new Stream([track]));
    const hook = call();
    loseConnection();
    const { result: actions } = renderHook(() =>
      useCallMediaActions('test', { current: false })
    );
    const press = () => {
      const { media, toggleCamera } = hook.result.current;
      void (device === 'camera'
        ? actions.current.runMediaAction(
            toggleCamera,
            device,
            media.videoEnabled
          )
        : actions.current.runMediaAction(
            ...microphonePress(hook.result.current)
          ));
    };
    await act(async () => press());
    const on = () =>
      device === 'camera'
        ? hook.result.current.media.videoEnabled
        : hook.result.current.media.audioEnabled;
    await waitFor(() => expect(on()).toBe(true));
    await act(async () => press());
    // A camera is released; a muted microphone stays open but gives silence.
    if (device === 'camera') expect(track.readyState).toBe('ended');
    else expect(track.enabled).toBe(false);
  }
);

it('stays muted when Mute is pressed twice before the connection answers', async () => {
  const track = new Track('audio');
  getUserMedia.mockImplementation(async () => new Stream([track]));
  const hook = call();
  const reply = mock.request.getMockImplementation();
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  mock.request.mockImplementation(async (message: Request) => {
    await answered;
    return reply?.(message);
  });
  const { result: actions } = renderHook(() =>
    useCallMediaActions('test', { current: false })
  );
  const presses: Promise<void>[] = [];
  const press = () =>
    act(async () => {
      presses.push(
        actions.current.runMediaAction(...microphonePress(hook.result.current))
      );
    });
  await press();
  await waitFor(() =>
    expect(hook.result.current.media.audioEnabled).toBe(true)
  );
  await press();
  await press();
  expect(track.enabled).toBe(false);
  await act(async () => {
    answer();
    await Promise.all(presses);
  });
  expect(track.enabled).toBe(false);
  expect(hook.result.current.media.audioEnabled).toBe(false);
});

it('drops a window that is picked after leaving', async () => {
  let pick!: (stream: MediaStream) => void;
  getDisplayMedia.mockReturnValueOnce(
    new Promise<MediaStream>((resolve) => {
      pick = resolve;
    })
  );
  const hook = call();
  let starting!: Promise<void>;
  await act(async () => {
    starting = hook.result.current.toggleScreenShare();
  });
  act(() => hook.result.current.leave());
  const { stream, track } = sharedWindow();
  await act(async () => {
    pick(stream);
    await starting;
  });
  expect(track.stop).toHaveBeenCalledOnce();
  expect(hook.result.current.media.screenEnabled).toBe(false);
  expect(requests('sfu.tracks.publish')).toEqual([]);
});
