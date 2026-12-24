import { expect, test } from 'bun:test';
import { ApiError } from '../src/ui/api';
import { Dictation, dictationKeys } from '../src/ui/dictation';
import type { Said } from '../src/ui/dictation';
import type { Clip } from '../src/ui/lib/voice-recording';
import type { Take, TakeHooks } from '../src/ui/lib/voice-take';

const sound: Clip = { audio: new Blob(['x']), mime: 'audio/wav', seconds: 1 };
let deleted = 0;
let kept = 0;
const clip: Said = { seconds: 1, take: { text: '', written: 0, drop: () => { deleted += 1; }, keep: async () => { kept += 1; return undefined; } } as unknown as Take };
type Hooks = TakeHooks;

function setup(write: (clip: Said, model: string, signal: AbortSignal) => Promise<string>, room: number | (() => number) = 1_000) {
  let hooks!: Hooks;
  const seen = { opened: 0, dropped: 0, text: [] as string[], google: 0, done: undefined as Clip['done'] };
  const dictation = new Dictation((options) => {
    hooks = options;
    seen.opened += 1;
    return { stop: () => options.onClip(clip), discard: () => { seen.dropped += 1; } };
  }, write);
  const start = () => dictation.start({ model: 'cohere-transcribe-2-nano', room: () => typeof room === 'number' ? room : room(), onText: (text) => seen.text.push(text), onGoogle: (sent) => { seen.google += 1; seen.done = sent.done; } });
  return { dictation, seen, start, hooks: () => hooks };
}
const settle = () => Bun.sleep(5);

test('speech becomes text in the message, once', async () => {
  const { dictation, seen, start, hooks } = setup(async () => ' Chào chị Hạnh. ');
  start();
  expect(dictation.current()?.name).toBe('opening');
  hooks().onStart();
  start();
  expect(seen.opened).toBe(1);
  expect(dictation.current()?.name).toBe('recording');
  dictation.stop();
  expect(dictation.current()?.name).toBe('writing');
  expect([deleted, kept]).toEqual([0, 0]);
  await settle();
  // The sound goes to those that are kept once its words are in the message, and not before.
  expect([seen.text, deleted, kept]).toEqual([['Chào chị Hạnh.'], 0, 1]);
  expect(dictation.current()).toBeUndefined();
});

test('discarding keeps everything out of the message, also while it is written down', async () => {
  let aborted = false;
  const { dictation, seen, start, hooks } = setup((_clip, _model, signal) => new Promise((resolve) => {
    signal.addEventListener('abort', () => { aborted = true; resolve('too late'); });
  }));
  start();
  dictation.stop();
  expect(seen.dropped).toBe(1);
  expect(dictation.current()).toBeUndefined();
  // The microphone answers after the person has left.
  hooks().onStart();
  hooks().onClip(clip);
  expect(dictation.current()).toBeUndefined();
  start();
  hooks().onStart();
  dictation.stop();
  dictation.discard();
  await settle();
  expect(aborted).toBe(true);
  expect(seen.text).toEqual([]);
  expect(dictation.current()).toBeUndefined();
});

test('a failure stays on this Mac until the person chooses', async () => {
  let fail = true;
  const { dictation, seen, start, hooks } = setup(async () => { if (fail) throw new ApiError('voice_local_failed'); return 'second try'; });
  start();
  hooks().onStart();
  dictation.stop();
  await settle();
  expect(dictation.current()).toMatchObject({ name: 'failed', clip });
  expect(seen.google).toBe(0);
  fail = false;
  dictation.retry();
  await settle();
  expect(seen.text).toEqual(['second try']);
  fail = true;
  start();
  hooks().onStart();
  dictation.stop();
  await settle();
  deleted = 0;
  await dictation.useGoogle();
  expect(seen.google).toBe(1);
  // Nobody has agreed to send it yet, so the encrypted one is still there.
  expect(deleted).toBe(0);
  seen.done!();
  expect(deleted).toBe(1);
  expect(dictation.current()).toBeUndefined();
});

test('words that do not fit are never cut', async () => {
  let room = 5;
  let written = 0;
  const { dictation, seen, start, hooks } = setup(async () => { written += 1; return 'four words too many'; }, () => room);
  start();
  hooks().onStart();
  dictation.stop();
  await settle();
  const waits = { name: 'failed', error: { code: 'voice_no_room' }, text: 'four words too many' };
  expect(dictation.current()).toMatchObject(waits);
  dictation.retry();
  expect(dictation.current()).toMatchObject(waits);
  expect(seen.text).toEqual([]);
  room = 100;
  dictation.retry();
  expect(seen.text).toEqual(['four words too many']);
  expect([written, dictation.current()]).toEqual([1, undefined]);
});

test('what was said before is not dropped by a new recording', async () => {
  let code = 'voice_local_failed';
  const { dictation, seen, start, hooks } = setup(async () => { throw new ApiError(code); });
  const fail = async () => { hooks().onStart(); dictation.stop(); await settle(); };
  expect(start()).toBe(true);
  await fail();
  expect(dictation.kept).toBe(true);
  expect(start()).toBe(false);
  expect([seen.opened, dictation.current()]).toMatchObject([1, { name: 'failed', clip }]);
  dictation.discard();
  // Nothing was heard, or the microphone never opened: there is nothing to keep.
  code = 'voice_no_speech';
  start();
  await fail();
  expect(start()).toBe(true);
  hooks().onError(new ApiError('voice_mic_denied'));
  expect(start()).toBe(true);
});

test('the shortcut: a short press switches, a long one holds', () => {
  let time = 0;
  let on = false;
  const log: string[] = [];
  const keys = dictationKeys({ start: () => { on = true; log.push('start'); }, stop: () => { on = false; log.push('stop'); }, active: () => on, letGo: () => { on = false; log.push('let go'); } });
  const down = (change: object = {}) => keys.keydown({ code: 'Space', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, repeat: false, timeStamp: time, preventDefault() {}, ...change });
  const up = (after: number, key = ' ', code = 'Space') => { time += after; keys.keyup({ key, code, timeStamp: time }); };
  down({ ctrlKey: false });
  down({ metaKey: true });
  expect(log).toEqual([]);
  down();
  up(100);
  expect(log).toEqual(['start']);
  down();
  up(100);
  expect(log).toEqual(['start', 'stop']);
  down();
  down({ repeat: true });
  // Letting go of any of the three ends it, once.
  up(900, 'Shift', 'ShiftLeft');
  up(10);
  expect(log).toEqual(['start', 'stop', 'start', 'let go']);
  down();
  time += 900;
  keys.blur({ timeStamp: time });
  expect(log).toEqual(['start', 'stop', 'start', 'let go', 'start', 'let go']);
  // It had ended by itself before the keys went up.
  down();
  on = false;
  up(900);
  expect(log.at(-1)).toBe('start');
});

test('a short press that a busy page hears late stays a short press', async () => {
  let on = false;
  const log: string[] = [];
  const keys = dictationKeys({ start: () => { on = true; log.push('start'); }, stop: () => log.push('stop'), active: () => on, letGo: () => log.push('let go') });
  keys.keydown({ code: 'Space', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, repeat: false, timeStamp: 1_000, preventDefault() {} });
  await Bun.sleep(400);
  keys.keyup({ code: 'Space', key: ' ', timeStamp: 1_060 });
  expect(log).toEqual(['start']);
});
