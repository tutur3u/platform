import { expect, test } from 'bun:test';
import { ApiError } from '../src/ui/api';
import {
  holdWhile,
  joinWords,
  makeDictate,
  MOST_SECONDS,
  type Ways,
} from '../src/ui/routes/chat/dictate';

const RATE = 16_000;
const speech = (seconds: number) =>
  Int16Array.from({ length: seconds * RATE }, (_, at) =>
    Math.round(8_000 * Math.sin(at / 5))
  );
const silence = (seconds: number) => new Int16Array(seconds * RATE);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function aPage() {
  const said: { name: string; bytes: number }[] = [];
  const put: [string, string][] = [];
  const now = {
    answers: [] as (string | { code: string })[],
    allowed: { value: null } as { value: null } | { code: string },
    problem: null as Error | null,
    closed: 0,
    hears: null as Parameters<Ways['listen']>[1] | null,
    signal: null as AbortSignal | null,
    hidden: () => {},
    /** Whether the page can be seen, for each time it is asked. */
    seen: [] as boolean[],
    hold: null as Promise<void> | null,
  };
  const dictate = makeDictate({
    async ask(name, values) {
      const { sound } = (values ?? {}) as { sound?: Uint8Array };
      said.push({ name, bytes: sound?.byteLength ?? 0 });
      if (name === 'open') return now.allowed as never;
      await now.hold;
      const answer = now.answers.shift() ?? '';
      return (typeof answer === 'string' ? { value: answer } : answer) as never;
    },
    async listen(signal, hears) {
      if (now.problem) throw now.problem;
      Object.assign(now, { hears, signal });
      return { close() {} };
    },
    closed: () => void (now.closed += 1),
    isSeen: () => now.seen.shift() ?? true,
    put: (chat, words) => void put.push([chat, words]),
    watch(stop) {
      now.hidden = stop;
      return () => {
        now.hidden = () => {};
      };
    },
  });
  const written = () => said.filter(({ name }) => name === 'write');
  return { dictate, now, put, written };
}

test('words stand in the box only after Done, in the order they were said', async () => {
  const { dictate, now, put, written } = aPage();
  now.answers = ['Order flour', 'and call Sam.'];
  await dictate.start('a');
  expect(dictate.now()?.state).toBe('recording');
  now.hears?.onAudio(speech(7), 0.5);
  now.hears?.onAudio(silence(1), 0);
  await settle();
  expect(dictate.now()).toMatchObject({ words: 'Order flour' });
  expect(put).toEqual([]);
  now.hears?.onAudio(speech(2), 0.5);
  dictate.stop();
  expect(now.signal?.aborted).toBe(true);
  expect(now.closed).toBe(1);
  await settle();
  expect(put).toEqual([['a', 'Order flour and call Sam.']]);
  expect(dictate.now()).toBeNull();
  expect(written().length).toBe(2);
});

test('Discard closes the microphone and keeps nothing, also of an answer on its way', async () => {
  const { dictate, now, put, written } = aPage();
  const { promise, resolve } = Promise.withResolvers<void>();
  now.hold = promise;
  now.answers = ['Secret'];
  await dictate.start('a');
  now.hears?.onAudio(speech(3), 0.5);
  dictate.stop();
  dictate.discard();
  expect(dictate.now()).toBeNull();
  resolve();
  await settle();
  expect(put).toEqual([]);
  // A later one starts with nothing of the first.
  now.answers = ['Second'];
  await dictate.start('b');
  now.hears?.onAudio(speech(1), 0.5);
  dictate.stop();
  await settle();
  expect(put).toEqual([['b', 'Second']]);
  expect(written().length).toBe(2);
});

test('a hidden page ends the recording, and what was said is written down', async () => {
  const { dictate, now, put } = aPage();
  now.answers = ['Still here'];
  await dictate.start();
  now.hears?.onAudio(speech(2), 0.5);
  now.hidden();
  expect(now.signal?.aborted).toBe(true);
  await settle();
  expect(put).toEqual([['', 'Still here']]);
});

test('when the model fails the microphone closes, and the sound waits for another try', async () => {
  const { dictate, now, put } = aPage();
  now.answers = [{ code: 'voice_local_failed' }, 'One', 'two'];
  await dictate.start('a');
  now.hears?.onAudio(speech(7), 0.5);
  now.hears?.onAudio(silence(1), 0);
  now.hears?.onAudio(speech(2), 0.5);
  await settle();
  expect(now.closed).toBe(1);
  expect(dictate.now()).toMatchObject({
    state: 'failed',
    code: 'voice_local_failed',
    canRetry: true,
  });
  dictate.retry();
  await settle();
  expect(put).toEqual([['a', 'One two']]);
});

test('without a yes, a microphone or a word it says why', async () => {
  const { dictate, now, put } = aPage();
  now.allowed = { code: 'microphone_off' };
  await dictate.start('a');
  expect(dictate.now()).toMatchObject({ code: 'microphone_off', canRetry: false });
  expect(now.hears).toBeNull();
  dictate.discard();
  now.allowed = { value: null };
  now.problem = new ApiError('voice_mic_missing');
  await dictate.start('a');
  expect(dictate.now()).toMatchObject({ code: 'voice_mic_missing' });
  dictate.discard();
  now.problem = null;
  await dictate.start('a');
  now.hears?.onAudio(silence(3), 0);
  dictate.stop();
  await settle();
  expect(dictate.now()).toMatchObject({ code: 'voice_no_speech' });
  expect(put).toEqual([]);
});

test('it ends by itself, and no piece is longer than the engine takes', async () => {
  const { dictate, now, written } = aPage();
  await dictate.start('a');
  for (let at = 0; at < MOST_SECONDS + 5 && now.closed === 0; at += 5)
    now.hears?.onAudio(speech(5), 0.5);
  expect(now.closed).toBe(1);
  await settle();
  expect(Math.max(...written().map(({ bytes }) => bytes))).toBeLessThanOrEqual(
    44 + 30 * RATE * 2
  );
});

test('words are joined with one space', () => {
  expect(joinWords('', 'a')).toBe('a');
  expect(joinWords('a', 'b')).toBe('a b');
  expect(joinWords('a\n', 'b')).toBe('a\nb');
});

test('a page that nobody can see any more records nothing', async () => {
  // Hidden before the yes, and hidden while the microphone was opening.
  for (const seen of [[false], [true, false]]) {
    const { dictate, now, put, written } = aPage();
    now.seen = seen;
    await dictate.start('a');
    expect(dictate.now()).toBeNull();
    expect(now.closed).toBe(1);
    expect(now.signal?.aborted ?? true).toBe(true);
    now.hears?.onAudio(speech(3), 0.5);
    await settle();
    expect(written()).toEqual([]);
    expect(put).toEqual([]);
  }
});

test('the app stays while a recording is not in the box, also after a failure', async () => {
  const { dictate, now } = aPage();
  const page = new EventTarget();
  holdWhile(page, dictate);
  const mayLeave = () =>
    page.dispatchEvent(
      new Event('tuturuuu:before-update', { cancelable: true })
    );
  expect(mayLeave()).toBe(true);
  now.answers = [{ code: 'failed' }, 'Order flour'];
  await dictate.start('a');
  expect(mayLeave()).toBe(false);
  const wait = Promise.withResolvers<void>();
  now.hold = wait.promise;
  now.hears?.onAudio(speech(2), 0.5);
  dictate.stop();
  expect(dictate.now()?.state).toBe('writing');
  expect(mayLeave()).toBe(false);
  wait.resolve();
  await settle();
  expect(dictate.now()).toMatchObject({ state: 'failed', canRetry: true });
  expect(mayLeave()).toBe(false);
  dictate.retry();
  await settle();
  expect(dictate.now()).toBeNull();
  expect(mayLeave()).toBe(true);
});
