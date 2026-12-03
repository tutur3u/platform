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
const sinks: string[] = [];
let contexts = 0;
class FakeAudio {
  state = 'suspended';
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
class RoutableAudio extends FakeAudio {
  setSinkId = (id: string) => {
    sinks.push(id);
    return id === 'gone'
      ? Promise.reject(new Error('NotFoundError'))
      : Promise.resolve();
  };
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
  sinks.length = 0;
  contexts = 0;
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
    ({ state, chatOpen = false, suppressed = false, outputDeviceId }) =>
      useCallSounds({
        state,
        prefs,
        enabled: true,
        connected: true,
        chatOpen,
        audioSuppressed: suppressed,
        outputDeviceId,
      }),
    {
      initialProps: { state: initial } as {
        state: CallState;
        chatOpen?: boolean;
        suppressed?: boolean;
        outputDeviceId?: string;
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

it('routes cues to the selected speaker and back to the default', async () => {
  vi.stubGlobal('AudioContext', RoutableAudio);
  const { rerender } = mount();
  rerender({ state: initial, outputDeviceId: 'desk' });
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  expect(sinks).toEqual(['desk']);
  rerender({ state: initial, outputDeviceId: 'headset' });
  rerender({ state: initial, outputDeviceId: '' });
  expect(sinks).toEqual(['desk', 'headset', '']);
});

it('keeps playing when the speaker cannot be selected', async () => {
  vi.stubGlobal('AudioContext', RoutableAudio);
  const { rerender } = mount();
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  expect(sinks).toEqual([]);
  await act(async () => rerender({ state: initial, outputDeviceId: 'gone' }));
  rerender({ state: withPeople('ann'), outputDeviceId: 'gone' });
  expect(sinks).toEqual(['gone', '']);
  expect(frequencies[0]).toBe(firstNote('join'));
});

/** A speaker switch that settles only when the test says so. */
function slowSwitch() {
  let finish = () => {};
  let closed = 0;
  class SlowAudio extends FakeAudio {
    override close = () => {
      closed += 1;
      return Promise.resolve();
    };
    setSinkId = () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      });
  }
  vi.stubGlobal('AudioContext', SlowAudio);
  return {
    finish: () => act(async () => finish()),
    closed: () => closed,
  };
}

async function unlocked() {
  const hook = mount();
  await act(async () => document.dispatchEvent(new Event('pointerdown')));
  return hook;
}

it('drops cues during a switch instead of using the old speaker or queueing', async () => {
  const sink = slowSwitch();
  const { rerender } = await unlocked();
  rerender({ state: initial, outputDeviceId: 'headset' });
  rerender({ state: withPeople('ann'), outputDeviceId: 'headset' });
  expect(frequencies).toEqual([]);
  await sink.finish();
  expect(frequencies).toEqual([]);
  now += PRESENCE_CUE_WINDOW_MS;
  rerender({ state: withPeople('ann', 'bo'), outputDeviceId: 'headset' });
  expect(frequencies[0]).toBe(firstNote('join'));
});

it('plays nothing late when shared audio starts during a switch', async () => {
  const sink = slowSwitch();
  const { rerender } = await unlocked();
  rerender({ state: initial, outputDeviceId: 'headset' });
  const state = withPeople('ann');
  rerender({ state, outputDeviceId: 'headset' });
  rerender({ state, suppressed: true, outputDeviceId: 'headset' });
  await sink.finish();
  expect(frequencies).toEqual([]);
});

it('abandons a pending switch when the call unmounts', async () => {
  const sink = slowSwitch();
  const { rerender, unmount } = await unlocked();
  rerender({ state: initial, outputDeviceId: 'headset' });
  unmount();
  await sink.finish();
  expect(sink.closed()).toBe(1);
  expect(contexts).toBe(1);
});

it.each([true, false])(
  'stays on the default speaker without setSinkId (selected before unlock: %s)',
  async (selectedBeforeUnlock) => {
    let resumes = 0;
    class UnroutableAudio extends FakeAudio {
      override resume = () => {
        resumes += 1;
        this.state = 'running';
        return Promise.resolve();
      };
    }
    vi.stubGlobal('AudioContext', UnroutableAudio);
    const { rerender } = mount();
    const select = () => rerender({ state: initial, outputDeviceId: 'desk' });
    if (selectedBeforeUnlock) select();
    await act(async () => document.dispatchEvent(new Event('pointerdown')));
    if (!selectedBeforeUnlock) await act(async () => select());
    rerender({ state: withPeople('ann'), outputDeviceId: 'desk' });
    expect(frequencies[0]).toBe(firstNote('join'));
    // Nothing was switched, so a running context is not touched again.
    expect(resumes).toBe(1);
    expect(contexts).toBe(1);
  }
);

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
