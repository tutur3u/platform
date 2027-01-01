import { afterEach, expect, test } from 'bun:test';
import { chatQuery } from '../src/ui/routes/chat/calls';
import { useAnswer } from '../src/ui/routes/chat/use-answer';
import { look, type Learned } from '../src/ui/routes/remembered/calls';
import { LearnedProblem, LearnedUnder } from '../src/ui/routes/remembered/learned';
import { lumenPage } from './lumen-rows-page';

const { app, mount, settle } = lumenPage();
const ok = (value: unknown) => ({ ok: true, value: { value } });
const no = (code: string) => ({ ok: true, value: { code } });
const held = () => {
  let end: (value: unknown) => void = () => {};
  const answer = new Promise<unknown>((resolve) => {
    end = (value) => resolve(ok(value));
  });
  return { answer, end };
};
const item = (id: string, status: Learned['status']): Learned => ({
  ...{ id, turn: 'old', kind: 'fact', text: 'Rye', stale: false },
  status,
});
const named = (name: string) =>
  app.asked.filter((one) => one.name === name).map(({ values }) => values);
/** The message that the last question was about. */
const lastTurn = () =>
  (app.asked.at(-1) as { values: { turn: string } }).values.turn;
afterEach(() => {
  app.answer = () => ({ ok: false, why: 'failed' });
});

test('what was kept before a question was edited can only be undone', async () => {
  let items = [item('a', 'accepted'), item('b', 'auto'), item('c', 'proposed')];
  app.answer = (name) => {
    if (name === 'remembered.learned') return ok({ mode: 'off', items });
    items = [item('a', 'undone'), ...items.slice(1)];
    return ok(items[0]);
  };
  const page = await mount(() => <LearnedUnder turn="old" isEarlier />);
  try {
    await page.until('Kept before you edited');
    expect(page.html().match(/<button/g)).toHaveLength(2);
    expect(page.html()).not.toContain('>Skip<');
    await page.press('Undo');
    await settle();
    expect(named('remembered.answer')).toEqual([
      { id: 'a', turn: 'old', verb: 'undo' },
    ]);
    // It says so, and offers nothing again. The other one keeps its Undo.
    expect(page.html().match(/<li/g)).toHaveLength(2);
    expect(page.html().match(/<button/g)).toHaveLength(1);
  } finally {
    await page.end();
  }
});

test('while learning is off, a look leaves what was kept with its Undo', async () => {
  const kept = { mode: 'off', items: [item('a', 'accepted')] };
  app.answer = () => ok(kept);
  const page = await mount(() => <LearnedUnder turn="old" />);
  try {
    await page.until('>Undo<');
    // The same question is asked again, and a read is on its way meanwhile.
    const read = held();
    app.answer = () => read.answer;
    void page.client.invalidateQueries();
    await settle();
    app.answer = (name) => ok(name === 'remembered.look' ? null : kept);
    await look(page.client, 'c', 'old');
    expect(page.html()).toContain('>Undo<');
    read.end({ mode: 'off', items: [] });
    await settle();
    expect(page.html()).toContain('>Undo<');
  } finally {
    await page.end();
  }
});

test('the look after an answer is at the new question, once', async () => {
  const next = held();
  const chat = (id: string) => ({
    thread: { id: 'c' },
    turns: [{ id, question: '', answer: '', sources: [], createdAt: 1 }],
    seen: '',
  });
  const old = held();
  let reads = 0;
  app.answer = (name) => {
    if (name === 'chat.running')
      return ok([{ chat: 'c', run: 'r', state: 'writing' }]);
    if (name === 'chat.next') return next.answer;
    if (name === 'chat.chat') {
      reads += 1;
      return reads === 1 ? old.answer : ok(chat('new'));
    }
    return ok(null);
  };
  const page = await mount(() => (
    <p>{useAnswer('c').pending ? 'is written' : 'is there'}</p>
  ));
  try {
    await page.until('is written');
    expect(named('chat.next')).toHaveLength(1);
    // It begins before the answer is done, and ends after it.
    const before = page.client.fetchQuery(chatQuery('c'));
    next.end({ change: 1, state: 'done', text: 'Rye' });
    await settle();
    expect(named('remembered.look')).toEqual([]);
    expect(named('chat.seenAnswer')).toEqual([]);
    old.end(chat('old'));
    await before;
    await page.until('is there');
    await settle();
    expect(named('remembered.look')).toEqual([{ chat: 'c', turn: 'new' }]);
    expect(named('chat.seenAnswer')).toHaveLength(1);
    expect(reads).toBe(2);
  } finally {
    await page.end();
  }
});

test('each one that was kept is named as it was saved, and its Undo is its own', async () => {
  const kept = new Map<string, Learned>([
    ['one', { ...item('a', 'accepted'), turn: 'one', made: 'Opens at eight' }],
    ['two', { ...item('b', 'accepted'), turn: 'two', made: 'Oat is sweet' }],
    [
      'three',
      {
        ...{ id: 'c', turn: 'three', kind: 'link', status: 'accepted' },
        ...{ stale: false, from: 'Lan', to: 'Oven', label: 'bought' },
      },
    ],
  ]);
  app.answer = (name) => {
    const turn = lastTurn();
    const now = kept.get(turn) as Learned;
    if (name === 'remembered.learned')
      return ok({ mode: 'review', items: [now] });
    // Its record is gone then, so the engine has no name for it.
    kept.set(turn, { ...now, status: 'undone', made: null });
    return ok(kept.get(turn));
  };
  const page = await mount(() => (
    <>
      {[...kept.keys()].map((turn) => (
        <LearnedUnder key={turn} turn={turn} isEarlier />
      ))}
    </>
  ));
  try {
    await page.until('Lan – Oven · bought');
    expect(page.html()).toContain('Opens at eight');
    // What was offered had other words.
    expect(page.html()).not.toContain('Rye');
    await page.fire('click', '[aria-label="Undo: Oat is sweet"]');
    expect(named('remembered.answer')).toEqual([
      { id: 'b', turn: 'two', verb: 'undo' },
    ]);
    expect(page.html()).toContain('Oat is sweet');
    expect(page.has('[aria-label="Undo: Oat is sweet"]')).toBe(false);
    expect(page.has('[aria-label="Undo: Opens at eight"]')).toBe(true);
  } finally {
    await page.end();
  }
});

test('a long chat shows every Undo, although the app takes 16 reads at once', async () => {
  const turns = Array.from({ length: 17 }, (_, at) => `t${at}`);
  let now = 0;
  let most = 0;
  let isHeld = true;
  const waits: (() => void)[] = [];
  app.answer = async () => {
    const turn = lastTurn();
    if (now >= 16) return no('busy');
    now += 1;
    most = Math.max(most, now);
    if (isHeld) await new Promise<void>((resolve) => waits.push(resolve));
    now -= 1;
    return ok({
      mode: 'off',
      items: [{ ...item(turn, 'accepted'), turn, made: `Fact ${turn}.` }],
    });
  };
  const page = await mount(() => (
    <>
      {turns.map((turn) => (
        <LearnedUnder key={turn} turn={turn} isEarlier />
      ))}
    </>
  ));
  try {
    expect(page.html()).not.toContain('Undo');
    isHeld = false;
    for (const go of waits) go();
    await page.until('Fact t16.');
    for (const turn of turns)
      expect(page.has(`[aria-label="Undo: Fact ${turn}."]`)).toBe(true);
    // Room is left for the other reads of the app.
    expect(most).toBeLessThan(16);
    // All are read again at once after each answer.
    await page.client.invalidateQueries();
    expect(most).toBeLessThan(16);
    expect(page.html()).not.toContain('Try again');
  } finally {
    await page.end();
  }
});

test('reads that nobody waits for any more leave their place to the next', async () => {
  const waits: (() => void)[] = [];
  app.answer = async () => {
    await new Promise<void>((resolve) => waits.push(resolve));
    return ok({ mode: 'off', items: [] });
  };
  const many = await mount(() => (
    <>
      {Array.from({ length: 9 }, (_, at) => (
        <LearnedUnder key={at} turn={`left${at}`} />
      ))}
    </>
  ));
  const begun = named('remembered.learned').length;
  await many.end();
  for (const go of waits) go();
  await settle();
  expect(named('remembered.learned')).toHaveLength(begun);
  app.answer = () => ok({ mode: 'off', items: [item('a', 'accepted')] });
  const page = await mount(() => <LearnedUnder turn="old" />);
  try {
    await page.until('>Undo<');
    expect(page.html()).toContain('>Undo<');
  } finally {
    await page.end();
  }
});

test('a read that fails says so, and can be tried again', async () => {
  app.answer = () => no('busy');
  const page = await mount(() => (
    <>
      <LearnedProblem turns={['old']} />
      <LearnedUnder turn="old" isEarlier />
    </>
  ));
  try {
    await page.until('couldn’t be loaded');
    app.answer = () => ok({ mode: 'off', items: [item('a', 'accepted')] });
    await page.press('Try again');
    await page.until('>Undo<');
    expect(page.html()).toContain('>Undo<');
    expect(page.html()).not.toContain('couldn’t be loaded');
  } finally {
    await page.end();
  }
});
