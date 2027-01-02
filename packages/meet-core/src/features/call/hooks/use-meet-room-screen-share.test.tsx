// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import { setScreenSmooth } from '../lib/sender-profile';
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

/** What others get: the track on the one publication of the screen. */
const sent = (peers: Peer[]) =>
  peers.flatMap(({ transceivers }) =>
    transceivers.map(({ sender }) => (sender as { track: Track | null }).track)
  );

function watchPeers() {
  const peers: Peer[] = [];
  vi.stubGlobal(
    'RTCPeerConnection',
    class extends Peer {
      constructor() {
        super();
        peers.push(this);
      }
    }
  );
  return peers;
}

it('shares something else in the same publication', async () => {
  const peers = watchPeers();
  const { hook, track } = await sharing();
  setScreenSmooth(track as unknown as MediaStreamTrack, true);
  const next = sharedWindow();
  let pick!: () => void;
  getDisplayMedia.mockReturnValueOnce(
    new Promise((resolve) => {
      pick = () => resolve(next.stream);
    })
  );
  let switching!: Promise<void>;
  await act(async () => {
    switching = hook.result.current.switchScreenShare();
  });
  // The others see the old picture while the picker is open.
  expect(track.readyState).toBe('live');
  expect(sent(peers)).toEqual([track]);
  await act(async () => {
    pick();
    await switching;
  });
  expect(sent(peers)).toEqual([next.track]);
  expect(next.track.contentHint).toBe('motion');
  expect(track.readyState).toBe('ended');
  expect(hook.result.current.screenStream).toBe(next.stream);
  expect(hook.result.current.media.screenEnabled).toBe(true);
  expect(requests('sfu.tracks.publish')).toHaveLength(1);
  expect(requests('sfu.tracks.close')).toEqual([]);
});

it.each([
  ['Permission denied', 'quiet'],
  ['Permission denied by system', 'NotAllowedError'],
])('keeps the share when nothing else is chosen (%s)', async (said, told) => {
  const { hook, stream, track } = await sharing();
  getDisplayMedia.mockRejectedValueOnce(
    new DOMException(said, 'NotAllowedError')
  );
  await act(async () =>
    expect(
      await hook.result.current.switchScreenShare().then(
        () => 'quiet',
        (error: Error) => error.name
      )
    ).toBe(told)
  );
  expect(track.readyState).toBe('live');
  expect(hook.result.current.screenStream).toBe(stream);
  expect(shownToOthers()).toBe(true);
});

it('shares nothing else once the share was stopped or while it waits', async () => {
  const { hook, track } = await sharing();
  const next = sharedWindow();
  let pick!: () => void;
  getDisplayMedia.mockReturnValueOnce(
    new Promise((resolve) => {
      pick = () => resolve(next.stream);
    })
  );
  let switching!: Promise<void>;
  await act(async () => {
    switching = hook.result.current.switchScreenShare();
  });
  await act(() => hook.result.current.toggleScreenShare());
  await act(async () => {
    pick();
    await switching;
  });
  for (const one of [track, next.track]) expect(one.readyState).toBe('ended');
  expect(hook.result.current.screenStream).toBeNull();
  expect(shownToOthers()).toBe(false);
});

it('stops a switched share at once without the connection', async () => {
  const { hook, track } = await sharing();
  const next = sharedWindow();
  getDisplayMedia.mockResolvedValueOnce(next.stream);
  await act(() => hook.result.current.switchScreenShare());
  loseConnection();
  await act(async () => void hook.result.current.toggleScreenShare());
  for (const one of [track, next.track]) expect(one.readyState).toBe('ended');
});

it('opens one picker for two presses', async () => {
  const { hook, stream } = await sharing();
  let close!: () => void;
  getDisplayMedia.mockReturnValueOnce(
    new Promise((_resolve, reject) => {
      close = () =>
        reject(new DOMException('Permission denied', 'NotAllowedError'));
    })
  );
  await act(async () => {
    const first = hook.result.current.switchScreenShare();
    await hook.result.current.switchScreenShare();
    close();
    await first;
  });
  expect(getDisplayMedia).toHaveBeenCalledTimes(2);
  expect(hook.result.current.screenStream).toBe(stream);
});

it.each([
  ['on', true, 'live', true],
  ['muted', false, 'live', false],
  ['muted and then ended', false, 'ended', false],
])(
  'starts the sound of the new choice as the old one was left (%s)',
  async (_left, on, readyState, next) => {
    const sounds = [new Track('audio'), new Track('audio')] as const;
    const [first, second] = sounds.map(
      (sound) => new Stream([new Track(), sound])
    );
    getDisplayMedia.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const hook = call();
    await act(() => hook.result.current.toggleScreenShare());
    Object.assign(sounds[0], { enabled: on, readyState });
    await act(() => hook.result.current.switchScreenShare());
    expect(hook.result.current.screenStream).toBe(second);
    expect(sounds[0].readyState).toBe('ended');
    expect(sounds[1].enabled).toBe(next);
  }
);

it('keeps the sound muted over a choice without sound, until a new share', async () => {
  const sounds = [1, 2, 3].map(() => new Track('audio'));
  const [first, second, later] = sounds.map(
    (sound) => new Stream([new Track(), sound])
  );
  getDisplayMedia
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(sharedWindow().stream)
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce(later);
  const hook = call();
  await act(() => hook.result.current.toggleScreenShare());
  Object.assign(sounds[0] as Track, { enabled: false });
  await act(() => hook.result.current.switchScreenShare());
  await act(() => hook.result.current.switchScreenShare());
  expect(hook.result.current.screenStream).toBe(second);
  expect(sounds[1]?.enabled).toBe(false);

  await act(() => hook.result.current.toggleScreenShare());
  await act(() => hook.result.current.toggleScreenShare());
  expect(hook.result.current.screenStream).toBe(later);
  expect(sounds[2]?.enabled).toBe(true);
});

it('keeps a new choice in view and sends it again when sending it fails', async () => {
  const peers = watchPeers();
  const { hook, track } = await sharing();
  const [published] = peers.flatMap(({ transceivers }) => transceivers);
  Object.assign(published?.sender ?? {}, {
    replaceTrack: () => Promise.reject(new Error('lost')),
  });
  const next = sharedWindow();
  getDisplayMedia.mockResolvedValueOnce(next.stream);
  await act(() =>
    expect(hook.result.current.switchScreenShare()).rejects.toThrow('lost')
  );
  expect(track.readyState).toBe('ended');
  expect(next.track.readyState).toBe('live');
  expect(hook.result.current.screenStream).toBe(next.stream);
  expect(hook.result.current.media.screenEnabled).toBe(true);
  await waitFor(() => expect(requests('sfu.tracks.publish')).toHaveLength(2));
  expect(sent(peers).at(-1)).toBe(next.track);

  await act(() => hook.result.current.toggleScreenShare());
  expect(next.track.readyState).toBe('ended');
  expect(hook.result.current.screenStream).toBeNull();
  expect(shownToOthers()).toBe(false);
});

it('fits a taller choice to the plan at once', async () => {
  const peers = watchPeers();
  const { hook } = await sharing();
  const [published] = peers.flatMap(({ transceivers }) => transceivers);
  const setParameters = vi.fn(async (_: RTCRtpSendParameters) => {});
  Object.assign(published?.sender ?? {}, { setParameters });
  Object.assign(peers[0] as Peer, { signalingState: 'stable' });
  const next = sharedWindow();
  next.track.getSettings = () => ({ height: 2160, width: 3840 });
  getDisplayMedia.mockResolvedValueOnce(next.stream);
  await act(() => hook.result.current.switchScreenShare());
  // Well before the regular pass, which comes every three seconds.
  await waitFor(() => expect(setParameters).toHaveBeenCalled());
  expect(
    setParameters.mock.lastCall?.[0].encodings[0]?.scaleResolutionDownBy
  ).toBe(3);
});

it('reports nothing when a share stops before its new picture is sent', async () => {
  const { hook } = await sharing();
  const next = {
    ...sharedWindow(),
    sound: new Track('audio'),
  };
  getDisplayMedia.mockResolvedValueOnce(new Stream([next.track, next.sound]));
  let fail!: (error: Error) => void;
  mock.request.mockImplementation(({ type }: Request) =>
    type === 'sfu.tracks.publish'
      ? new Promise((_resolve, reject) => {
          fail = reject;
        })
      : Promise.resolve({})
  );
  let switching!: Promise<void>;
  await act(async () => {
    switching = hook.result.current.switchScreenShare();
  });
  expect(fail).toBeTypeOf('function');
  await act(async () => {
    const stopping = hook.result.current.toggleScreenShare();
    fail(new Error('lost'));
    await Promise.all([expect(switching).resolves.toBeUndefined(), stopping]);
  });
  for (const one of [next.track, next.sound])
    expect(one.readyState).toBe('ended');
  expect(hook.result.current.screenStream).toBeNull();
});
