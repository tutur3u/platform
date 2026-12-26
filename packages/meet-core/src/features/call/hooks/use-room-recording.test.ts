// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MeetRoomController } from '../lib/room-controller';

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  upload: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  uploadMeetRoomRecording: mocks.upload,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../lib/room-recorder', () => ({
  RoomRecorder: class {
    prepare = mocks.prepare;
    dispose = mocks.dispose;
    update() {}
    async start() {
      return { getVideoTracks: () => [{}] };
    }
  },
}));

import { toast } from '@tuturuuu/ui/sonner';
import { useRoomRecording } from './use-room-recording';

class Recorder extends EventTarget {
  static instance: Recorder;
  static isTypeSupported() {
    return true;
  }
  constructor() {
    super();
    Recorder.instance = this;
  }
  state = 'inactive';
  mimeType = 'video/webm';
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    const event = new Event('dataavailable');
    Object.defineProperty(event, 'data', { value: new Blob(['media']) });
    this.dispatchEvent(event);
    this.dispatchEvent(new Event('stop'));
  }
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.prepare.mockResolvedValue(undefined);
  mocks.upload.mockResolvedValue({});
  vi.stubGlobal('MediaRecorder', Recorder);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const makeRoom = (control: MeetRoomController['controlRecording']) =>
  ({
    controlRecording: control,
    connectionStatus: 'open',
    state: {
      recording: { state: 'idle', sessionId: null },
      selfUserId: 'self',
      ended: false,
    },
  }) as unknown as MeetRoomController;
it('unlocks audio before requesting the shared lease and saves before releasing it', async () => {
  const control = vi.fn(async () => undefined);
  const room = makeRoom(control);
  const { result } = renderHook(() => useRoomRecording(room, 'meeting', []));
  await act(async () => {
    await result.current.toggle();
  });
  expect(mocks.prepare.mock.invocationCallOrder[0]).toBeLessThan(
    control.mock.invocationCallOrder[0]!
  );
  expect(result.current.isRecording).toBe(true);
  await act(async () => {
    await result.current.stop();
  });
  expect(mocks.upload.mock.invocationCallOrder[0]).toBeLessThan(
    control.mock.invocationCallOrder.at(-1)!
  );
  expect(result.current.isRecording).toBe(false);
});
it('does not restore recording UI after cancellation during the recording acknowledgement', async () => {
  let acknowledge!: () => void;
  const control = vi.fn(async (state: string) => {
    if (state === 'recording')
      await new Promise<void>((resolve) => {
        acknowledge = resolve;
      });
  });
  const room = makeRoom(control);
  const { result } = renderHook(() => useRoomRecording(room, 'meeting', []));
  let start!: Promise<void>;
  act(() => {
    start = result.current.toggle();
  });
  await waitFor(() => expect(acknowledge).toBeTypeOf('function'));
  await act(async () => {
    await result.current.stop();
    acknowledge();
    await start;
  });
  expect(result.current.isRecording).toBe(false);
});
it('ends the recorder in the same step as the stop and saves what it has', async () => {
  const room = makeRoom(vi.fn(async () => undefined));
  const { result } = renderHook(() => useRoomRecording(room, 'meeting', []));
  await act(async () => {
    await result.current.toggle();
  });
  await act(async () => {
    const saved = result.current.stop();
    expect(Recorder.instance.state).toBe('inactive');
    await saved;
  });
  const blob = mocks.upload.mock.calls[0]![2] as Blob;
  expect(blob.size).toBe('media'.length);
});
/** A recording that the room has listed, and a way to change what it lists. */
async function listedRecording(
  control: MeetRoomController['controlRecording']
) {
  const view = renderHook(
    (room: MeetRoomController) => useRoomRecording(room, 'meeting', []),
    { initialProps: makeRoom(control) }
  );
  let current = makeRoom(control);
  const list = (state: string, sessionId: string | null) => {
    const room = makeRoom(control);
    Object.assign(room.state, {
      recording: {
        state,
        sessionId,
        ...(sessionId ? { ownerDeviceId: 'self' } : {}),
      },
    });
    current = room;
    view.rerender(room);
  };
  await act(async () => {
    await view.result.current.toggle();
  });
  const id = vi.mocked(control).mock.calls[0]![1]!;
  await act(async () => list('recording', id));
  const connect = (connectionStatus: MeetRoomController['connectionStatus']) =>
    view.rerender({ ...current, connectionStatus });
  expect(Recorder.instance.state).toBe('recording');
  return { ...view, connect, id, list };
}
it('stops and saves once the room no longer lists the recording', async () => {
  const { id, list, result } = await listedRecording(
    vi.fn(async () => undefined)
  );
  await act(async () => list('idle', null));
  expect(Recorder.instance.state).toBe('inactive');
  await waitFor(() => expect(result.current.isRecording).toBe(false));
  expect(mocks.upload).toHaveBeenCalledExactlyOnceWith(
    'meeting',
    id,
    expect.any(Blob)
  );
  expect(toast.info).toHaveBeenCalledExactlyOnceWith('recording_interrupted', {
    duration: 15_000,
  });
  expect(toast.success).toHaveBeenCalledExactlyOnceWith('recording_saved');
});
it('ends the running recording on a second press and starts no other', async () => {
  const control = vi.fn(async (_state: string) => undefined);
  // This room never lists the recording, as after a lost connection.
  const room = makeRoom(control);
  const { result } = renderHook(() => useRoomRecording(room, 'meeting', []));
  await act(async () => {
    await result.current.toggle();
  });
  const first = Recorder.instance;
  await act(async () => {
    await result.current.toggle();
  });
  expect(first.state).toBe('inactive');
  expect(Recorder.instance).toBe(first);
  expect(control.mock.calls.filter(([s]) => s === 'starting')).toHaveLength(1);
  expect(mocks.upload).toHaveBeenCalledOnce();
});
it('keeps recording while the room lists it, also after a reconnect', async () => {
  const { id, list, result } = await listedRecording(
    vi.fn(async () => undefined)
  );
  await act(async () => list('recording', id));
  expect(Recorder.instance.state).toBe('recording');
  expect(result.current.isRecording).toBe(true);
  expect(mocks.upload).not.toHaveBeenCalled();
});
it('stops on the button while the room is out of reach', async () => {
  let reachable = true;
  const { result } = await listedRecording(
    vi.fn(async () => {
      if (!reachable) throw new Error('signaling_closed');
    })
  );
  reachable = false;
  await act(async () => {
    await result.current.toggle();
  });
  expect(Recorder.instance.state).toBe('inactive');
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(result.current.isRecording).toBe(false);
});
it('tells the room about the end as soon as it is back', async () => {
  let reachable = true;
  const control = vi.fn(async (_state: string, _id?: string) => {
    if (!reachable) throw new Error('signaling_closed');
  });
  const { connect, id, list, result } = await listedRecording(control);
  reachable = false;
  await act(async () => connect('reconnecting'));
  await act(async () => {
    await result.current.toggle();
  });
  control.mockClear();
  reachable = true;
  await act(async () => connect('open'));
  expect(control.mock.calls).toEqual([['idle', id]]);
  await act(async () => list('idle', null));
  expect(control).toHaveBeenCalledOnce();
});
it('ends and saves the recording after 30 seconds without the room', async () => {
  const { connect, result } = await listedRecording(
    vi.fn(async () => undefined)
  );
  vi.useFakeTimers();
  try {
    await act(async () => connect('reconnecting'));
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    // Another failed attempt doesn't start the time again.
    await act(async () => connect('error'));
    await act(async () => vi.advanceTimersByTimeAsync(9_999));
    expect(Recorder.instance.state).toBe('recording');
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(Recorder.instance.state).toBe('inactive');
    expect(result.current.isRecording).toBe(false);
    expect(mocks.upload).toHaveBeenCalledOnce();
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(
      'recording_interrupted',
      { duration: 15_000 }
    );
  } finally {
    vi.useRealTimers();
  }
});
it('keeps recording when the room is back within 30 seconds', async () => {
  const { connect } = await listedRecording(vi.fn(async () => undefined));
  vi.useFakeTimers();
  try {
    await act(async () => connect('reconnecting'));
    await act(async () => vi.advanceTimersByTimeAsync(29_000));
    await act(async () => connect('open'));
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(Recorder.instance.state).toBe('recording');
    expect(toast.info).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
it('does not upload failed capture as a ready room recording', async () => {
  const room = makeRoom(vi.fn(async () => undefined));
  const { result } = renderHook(() => useRoomRecording(room, 'meeting', []));
  await act(async () => {
    await result.current.toggle();
  });
  await act(async () => {
    Recorder.instance.dispatchEvent(new Event('error'));
  });
  await waitFor(() => expect(result.current.isRecording).toBe(false));
  expect(mocks.upload).not.toHaveBeenCalled();
});
