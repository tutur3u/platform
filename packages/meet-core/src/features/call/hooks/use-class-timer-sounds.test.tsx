// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ClassTimer } from '@tuturuuu/realtime/meet';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_CALL_SOUND_PREFS } from '../lib/call-sounds';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import { CLASS_TIMER_TONES } from '../lib/class-timer-sound-tones';
import {
  CLASS_TIMER_SOUND_MUTE_KEY,
  useClassTimerSoundMute,
} from './use-class-timer-sound-mute';
import { useCallSounds } from './use-call-sounds';
import { useClassTimerSounds } from './use-class-timer-sounds';
import { useCueOutput, useCueOutputSink } from './use-cue-output';

const frequencies: number[] = [];
let contexts = 0;
const setSinkId = vi.fn((_id: string) => Promise.resolve());
const playback = vi.hoisted(() => ({ volume: 1 }));
vi.mock('../components/playback-volume', () => ({
  usePlaybackVolume: () => playback.volume,
}));

class FakeAudio {
  constructor() {
    contexts += 1;
  }
  state = 'suspended';
  setSinkId = setSinkId;
  currentTime = 0;
  destination = {};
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

const START = Date.parse('2026-12-05T02:00:00.000Z');
const first = (cue: keyof typeof CLASS_TIMER_TONES) =>
  CLASS_TIMER_TONES[cue][0]!.frequency;
const timerAt = (sounds?: boolean): ClassTimer => ({
  id: 'run-1',
  status: 'running',
  durationMs: 60_000,
  remainingMs: 60_000,
  endsAt: new Date(START + 60_000).toISOString(),
  updatedAt: new Date(START).toISOString(),
  ...(sounds === undefined ? {} : { sounds }),
});

beforeEach(() => {
  vi.useFakeTimers({ now: START - 1000 });
  frequencies.length = 0;
  contexts = 0;
  setSinkId.mockReset();
  setSinkId.mockImplementation(() => Promise.resolve());
  playback.volume = 1;
  vi.stubGlobal('AudioContext', FakeAudio);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

type Props = {
  timer: ClassTimer | null;
  enabled?: boolean;
  outputDeviceId?: string;
};
function mount(props: Props = { timer: null }) {
  return renderHook(
    ({ timer, enabled = true, outputDeviceId = '' }: Props) => {
      const output = useCueOutput();
      useCueOutputSink(output, outputDeviceId);
      useClassTimerSounds({ timer, enabled, output });
    },
    { initialProps: props }
  );
}
const unlock = () =>
  act(async () => document.dispatchEvent(new Event('pointerdown')));
const advance = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });

it('plays the start cue after the join gesture and the end chime once', async () => {
  const view = mount();
  await unlock();
  vi.setSystemTime(START);
  view.rerender({ timer: timerAt() });
  expect(frequencies[0]).toBe(first('start'));
  frequencies.length = 0;
  await advance(65_000);
  const ticks = frequencies.filter((f) => f === first('tick')).length;
  expect(ticks).toBe(6);
  expect(frequencies.filter((f) => f === first('end'))).toHaveLength(1);
  frequencies.length = 0;
  view.rerender({ timer: { ...timerAt() } });
  await advance(5000);
  expect(frequencies).toEqual([]);
});

it('stays silent before any gesture', async () => {
  const view = mount();
  vi.setSystemTime(START);
  view.rerender({ timer: timerAt() });
  expect(frequencies).toEqual([]);
});

it('respects the host switch', async () => {
  const view = mount();
  await unlock();
  vi.setSystemTime(START);
  view.rerender({ timer: timerAt(false) });
  await advance(65_000);
  expect(frequencies).toEqual([]);
});

it('respects this viewer mute without replaying cues on unmute', async () => {
  const mute = renderHook(() => useClassTimerSoundMute());
  act(() => mute.result.current.setMuted(true));
  expect(window.localStorage.getItem(CLASS_TIMER_SOUND_MUTE_KEY)).toBe('1');
  const view = mount();
  await unlock();
  vi.setSystemTime(START);
  view.rerender({ timer: timerAt() });
  await advance(52_000);
  expect(frequencies).toEqual([]);
  act(() => mute.result.current.setMuted(false));
  await advance(500);
  expect(frequencies).toEqual([]);
  await advance(4000);
  expect(frequencies).toContain(first('tick'));
  expect(frequencies).not.toContain(first('start'));
});

it('keeps the mute when storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  const mute = renderHook(() => useClassTimerSoundMute());
  act(() => mute.result.current.setMuted(true));
  expect(mute.result.current.muted).toBe(true);
  act(() => mute.result.current.setMuted(false));
  expect(mute.result.current.muted).toBe(false);
  vi.restoreAllMocks();
});

it('plays nothing for a late joiner whose timer already ended', async () => {
  vi.setSystemTime(START + 120_000);
  const view = mount({ timer: null });
  await unlock();
  view.rerender({ timer: timerAt() });
  await advance(5000);
  expect(frequencies).toEqual([]);
});

it('plays on the chosen speaker where the browser allows it', async () => {
  const view = mount({ timer: null, outputDeviceId: 'speaker-2' });
  await unlock();
  vi.setSystemTime(START);
  view.rerender({ timer: timerAt(), outputDeviceId: 'speaker-2' });
  expect(setSinkId).toHaveBeenCalledWith('speaker-2');
  expect(frequencies[0]).toBe(first('start'));
});

it('records the speaker only once the browser accepts it', async () => {
  setSinkId.mockImplementationOnce(() => Promise.reject(new Error('busy')));
  const view = mount({ timer: null, outputDeviceId: 'speaker-2' });
  await unlock();
  expect(setSinkId).toHaveBeenCalledTimes(1);
  vi.setSystemTime(START);
  // The refused switch is retried before the next cue plays.
  view.rerender({ timer: timerAt(), outputDeviceId: 'speaker-2' });
  expect(setSinkId).toHaveBeenCalledTimes(2);
  await act(async () => {});
  view.rerender({ timer: { ...timerAt() }, outputDeviceId: 'speaker-2' });
  expect(setSinkId).toHaveBeenCalledTimes(2);
});

it('shares one audio context between call and timer cues', async () => {
  renderHook(() => {
    const output = useCueOutput();
    useCallSounds({
      state: { ...INITIAL_CALL_STATE, admission: 'admitted' },
      prefs: DEFAULT_CALL_SOUND_PREFS,
      enabled: true,
      connected: true,
      chatOpen: false,
      output,
    });
    useClassTimerSounds({ timer: timerAt(), enabled: true, output });
  });
  await unlock();
  expect(contexts).toBe(1);
});
