// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CUE_TONES } from '../lib/call-sound-tones';
import {
  type CallSoundPrefs,
  DEFAULT_CALL_SOUND_PREFS,
  PRESENCE_CUE_WINDOW_MS,
} from '../lib/call-sounds';
import { type CallState, INITIAL_CALL_STATE } from '../lib/call-state';
import {
  CALL_SOUND_PREFS_KEY,
  useCallSoundPrefs,
} from './use-call-sound-prefs';
import { useCallSounds } from './use-call-sounds';

const frequencies: number[] = [];
let contexts = 0;
const setSinkId = vi.fn(() => Promise.resolve());
const playback = vi.hoisted(() => ({ volume: 1 }));
vi.mock('../components/playback-volume', () => ({
  usePlaybackVolume: () => playback.volume,
}));
class FakeAudio {
  state = 'suspended';
  setSinkId = setSinkId;
  currentTime = 0;
  destination = {};
  constructor() {
    contexts += 1;
  }
  resume = () => {
    this.state = 'running';
    return Promise.resolve();
  };
  close = () => Promise.resolve();
  createOscillator = () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    frequency: {
      setValueAtTime: (value: number) => frequencies.push(value),
      exponentialRampToValueAtTime: vi.fn(),
    },
    start: vi.fn(),
    stop: vi.fn(),
  });
  createGain = () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    gain: {
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
  });
}

/** The browser keeps the context suspended despite the resume request. */
class BlockedAudio extends FakeAudio {
  override resume = () => Promise.resolve();
}
const person = (userId: string) =>
  ({ userId, displayName: userId }) as MeetRealtimePresence;
const initial: CallState = {
  ...INITIAL_CALL_STATE,
  admission: 'admitted',
  role: 'participant',
  selfUserId: 'self',
  participants: { self: person('self') },
};
const withPeople = (...ids: string[]): CallState => ({
  ...initial,
  participants: Object.fromEntries(
    ['self', ...ids].map((id) => [id, person(id)])
  ),
});
const firstNote = (cue: keyof typeof CUE_TONES) => CUE_TONES[cue][0]!.frequency;

let now = 10_000;
beforeEach(() => {
  frequencies.length = 0;
  contexts = 0;
  setSinkId.mockClear();
  playback.volume = 1;
  now = 10_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.stubGlobal('AudioContext', FakeAudio);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function mount(prefs: CallSoundPrefs = DEFAULT_CALL_SOUND_PREFS) {
  return renderHook(
    ({ state, chatOpen = false, suppressed = false }) =>
      useCallSounds({
        state,
        prefs,
        enabled: true,
        connected: true,
        chatOpen,
        audioSuppressed: suppressed,
      }),
    {
      initialProps: { state: initial } as {
        state: CallState;
        chatOpen?: boolean;
        suppressed?: boolean;
      },
    }
  );
}

it('stays silent until the page has been interacted with', async () => {
  const { rerender } = mount();
  rerender({ state: withPeople('ann') });
  expect(contexts).toBe(0);
  expect(frequencies).toEqual([]);
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  now += PRESENCE_CUE_WINDOW_MS;
  rerender({ state: withPeople('ann', 'bo') });
  expect(contexts).toBe(1);
  expect(frequencies[0]).toBe(firstNote('join'));
});

it('stays silent while the context is still suspended', async () => {
  vi.stubGlobal('AudioContext', BlockedAudio);
  const { rerender } = mount();
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  rerender({ state: withPeople('ann') });
  expect(contexts).toBe(1);
  expect(frequencies).toEqual([]);
});

const press = (type = 'pointerdown', extra: object = {}) =>
  act(async () => {
    document.dispatchEvent(Object.assign(new Event(type), extra));
  });
/** Every update adds a newcomer, outside the join burst window. */
function arrive(rerender: ReturnType<typeof mount>['rerender'], n: number) {
  now += PRESENCE_CUE_WINDOW_MS;
  rerender({ state: withPeople(`p${n}`) });
}

it('never calls setSinkId, so cues stay on the default output', async () => {
  const { rerender } = mount();
  await press();
  for (let n = 0; n < 3; n++) arrive(rerender, n);
  await press('keydown');
  expect(frequencies).not.toEqual([]);
  expect(setSinkId).not.toHaveBeenCalled();
});

it('keeps at most one resume in flight under 100 room updates', async () => {
  const resume = vi.fn(() => new Promise<void>(() => {}));
  class PendingAudio extends FakeAudio {
    override resume = resume;
  }
  vi.stubGlobal('AudioContext', PendingAudio);
  const { rerender } = mount();
  for (let n = 0; n < 100; n++) {
    await press(n % 2 ? 'keydown' : 'pointerdown');
    rerender({ state: withPeople(`p${n}`) });
  }
  expect(resume).toHaveBeenCalledTimes(1);
  expect(contexts).toBe(1);
  expect(frequencies).toEqual([]);
});

it.each(['closed', 'failed'])(
  'recovers on the next gesture after a %s context',
  async (kind) => {
    const made: FakeAudio[] = [];
    class FirstOneBreaks extends FakeAudio {
      constructor() {
        super();
        made.push(this);
        if (kind === 'failed' && made.length === 1)
          this.resume = () => Promise.reject(new Error('InvalidStateError'));
      }
    }
    vi.stubGlobal('AudioContext', FirstOneBreaks);
    const { rerender } = mount();
    await press();
    if (kind === 'closed') made[0]!.state = 'closed';
    arrive(rerender, 0);
    expect(frequencies).toEqual([]);
    await press();
    // The cue missed while audio was stopped is not replayed.
    expect(frequencies).toEqual([]);
    arrive(rerender, 1);
    expect(contexts).toBe(2);
    expect(frequencies[0]).toBe(firstNote('join'));
  }
);

it.each(['muted', 'shared audio'])(
  'respects %s at play time and replays nothing afterwards',
  async (silence) => {
    const { rerender } = mount();
    await press();
    playback.volume = silence === 'muted' ? 0 : 1;
    const state = withPeople('ann');
    const suppressed = silence === 'shared audio';
    rerender({ state, suppressed });
    playback.volume = 1;
    rerender({ state });
    expect(frequencies).toEqual([]);
    // The silenced cue took no throttle slot, so the next arrival sounds.
    rerender({ state: withPeople('ann', 'bo') });
    expect(frequencies[0]).toBe(firstNote('join'));
  }
);

it('starts audio on a touch release, not on the touch press', async () => {
  mount();
  await press('pointerdown', { pointerType: 'touch' });
  expect(contexts).toBe(0);
  await press('pointerup', { pointerType: 'touch' });
  expect(contexts).toBe(1);
});

it('closes the context when the call unmounts', async () => {
  const close = vi.fn(() => Promise.resolve());
  class ClosingAudio extends FakeAudio {
    override close = close;
  }
  vi.stubGlobal('AudioContext', ClosingAudio);
  const { unmount } = mount();
  await press();
  unmount();
  await press();
  expect(close).toHaveBeenCalledTimes(1);
  expect(contexts).toBe(1);
});

it('plays distinct cues, never for our own hand, and collapses join bursts', async () => {
  const { rerender } = mount();
  await act(async () => document.dispatchEvent(new Event('keydown')));
  rerender({ state: withPeople('ann') });
  now += 500;
  rerender({ state: withPeople('ann', 'bo') });
  now += 500;
  rerender({ state: withPeople('ann', 'bo', 'cy') });
  expect(frequencies.filter((f) => f === firstNote('join'))).toHaveLength(1);
  frequencies.length = 0;
  now += 500;
  const raised = (ids: string[]) => ({
    ...withPeople('ann', 'bo', 'cy'),
    stage: { ...initial.stage, raisedHandUserIds: ids },
  });
  rerender({ state: raised(['self']) });
  expect(frequencies).toEqual([]);
  now += 500;
  rerender({ state: raised(['self', 'ann']) });
  expect(frequencies).toEqual([firstNote('hand')]);
  frequencies.length = 0;
  now += PRESENCE_CUE_WINDOW_MS;
  rerender({ state: withPeople('ann', 'bo') });
  expect(frequencies[0]).toBe(firstNote('leave'));
});

it('keeps join cues off in large rooms by default', async () => {
  const crowd = Array.from({ length: 13 }, (_, n) => `p${n}`);
  const { rerender } = mount();
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  rerender({ state: withPeople(...crowd) });
  now += PRESENCE_CUE_WINDOW_MS;
  rerender({ state: withPeople(...crowd, 'late') });
  expect(frequencies).toEqual([]);
});

it('respects shared same-room audio and the master toggle', async () => {
  const { rerender } = mount({ ...DEFAULT_CALL_SOUND_PREFS, enabled: false });
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  rerender({ state: withPeople('ann') });
  expect(frequencies).toEqual([]);
  cleanup();
  const second = mount();
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  second.rerender({ state: withPeople('ann'), suppressed: true });
  expect(frequencies).toEqual([]);
});

it('persists the settings toggles per device', () => {
  const { result } = renderHook(() => useCallSoundPrefs());
  expect(result.current.prefs).toEqual(DEFAULT_CALL_SOUND_PREFS);
  act(() => result.current.setCue('chat', false));
  act(() => result.current.setLargeRoomPresence(true));
  expect(result.current.prefs.cues.chat).toBe(false);
  expect(result.current.prefs.largeRoomPresence).toBe(true);
  expect(
    JSON.parse(window.localStorage.getItem(CALL_SOUND_PREFS_KEY) ?? '{}')
  ).toMatchObject({ cues: { chat: false }, largeRoomPresence: true });
  act(() => result.current.setEnabled(false));
  const reopened = renderHook(() => useCallSoundPrefs());
  expect(reopened.result.current.prefs.enabled).toBe(false);
});

it('chimes in the lobby when admitted, before joining', async () => {
  const lobby = renderHook(
    ({ state }) =>
      useCallSounds({
        state,
        prefs: DEFAULT_CALL_SOUND_PREFS,
        enabled: false,
        connected: true,
        chatOpen: false,
      }),
    {
      initialProps: {
        state: { ...initial, admission: 'waiting' } as CallState,
      },
    }
  );
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  lobby.rerender({ state: withPeople('ann') });
  expect(frequencies[0]).toBe(firstNote('admitted'));
  frequencies.length = 0;
  now += PRESENCE_CUE_WINDOW_MS;
  lobby.rerender({ state: withPeople('ann', 'bo') });
  expect(frequencies).toEqual([]);
});
