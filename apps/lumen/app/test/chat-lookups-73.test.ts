// Lookups together with what a request says of its records since: weaker matches, empty fields, tags and little effort. And
// the one time that Google is asked again. Everything is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import { ASK_CHARS } from '../src/generate/types';
import { CHAT_LOOKUPS } from '../src/lookups/types';
import { cleanUp, code, NEEDLE, search, town } from './fixtures/lookup-town';
import { asks, results, says, spoken } from './fixtures/lookup-wire';

afterEach(cleanUp);
const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
const errors = (own: Awaited<ReturnType<typeof town>>) => own.usage().map(({ error }) => error);

describe('a reply of Google without a word', () => {
  const looks = () => asks('google', [search('Ines Vale')], 1);
  const empty = () => says('google', '');

  test('is asked for once more, with the same request, and both are counted', async () => {
    const own = await town('google', [looks, empty, () => says('google', 'Ines Vale.')]);
    const chat = await own.open();
    expect(code(await own.ask(chat))).toBe('done');
    expect(own.calls).toHaveLength(3);
    expect(own.calls[2]!.body).toEqual(own.calls[1]!.body);
    const [turn] = (await own.detail(chat)).turns;
    expect(turn!.answer).toBe('Ines Vale.');
    expect(errors(own)).toEqual([null, 'generation_empty', null]);
    expect(turn!.usage).toMatchObject({ inputTokens: 30, outputTokens: 15 });
  });

  test('also the first one, before anything was looked up', async () => {
    const own = await town('google', [empty, () => says('google', 'Ines Vale.')]);
    expect(code(await own.ask(await own.open()))).toBe('done');
    expect(own.calls).toHaveLength(2);
  });

  test('is not asked for a third time, not even after another lookup', async () => {
    const twice = await town('google', [looks, empty]);
    expect(code(await twice.ask(await twice.open()))).toBe('generation_empty');
    expect(errors(twice)).toEqual([null, 'generation_empty', 'generation_empty']);
    const later = await town('google', [looks, empty, looks, empty]);
    expect(code(await later.ask(await later.open()))).toBe('generation_empty');
    expect(later.calls).toHaveLength(4);
  });

  test('makes no more than one request over the usual number', async () => {
    const own = await town('google', [empty, looks]);
    expect(code(await own.ask(await own.open()))).toBe('generation_empty');
    expect(own.calls).toHaveLength(CHAT_LOOKUPS.rounds + 1);
  });

  test('is final once words of it were shown', async () => {
    const own = await town('google', [(_input, _, at) => asks('google', [search(`Quarry ${at}`)], at, 'One moment. ')]);
    expect(code(await own.ask(await own.open()))).toBe('generation_empty');
    expect(own.calls).toHaveLength(CHAT_LOOKUPS.rounds + 1);
  });

  test('is not asked for again when a record of it was deleted meanwhile, or the person stopped', async () => {
    for (const change of ['delete', 'stop'] as const) {
      const own = await town('google', [looks, empty, () => says('google', 'Never.')]);
      let again = 0;
      await own.ask(await own.open(), NEEDLE, ({ type }, stop) => {
        if (type !== 'again' || (again += 1) !== 1) return;
        if (change === 'delete') own.store.deleteRecord(own.lantern); else stop();
      });
      await Bun.sleep(50);
      expect(own.calls.length).toBeLessThan(3);
    }
    const own = await town('google', [looks, () => { own.store.deleteRecord(own.lantern); return empty(); }, () => says('google', 'Never.')]);
    expect(code(await own.ask(await own.open()))).toBe('reply_stopped');
    expect(own.calls).toHaveLength(2);
  });

  test('and of the other providers it is an error at once', async () => {
    for (const provider of ['openai', 'anthropic']) {
      const own = await town(provider, [() => asks(provider, [search('Ines Vale')], 1), () => says(provider, '')]);
      expect(code(await own.ask(await own.open()))).toBe('generation_empty');
      expect(own.calls).toHaveLength(2);
    }
  });
});

test('weaker matches and lookups together stay within the room of both', async () => {
  const own = await town('openai', [(_input, _, at) => asks('openai', [search(`tar ropes barrel ${at}`), search(`oak planks ${at}`)], at)]);
  const files = own.store.createCollection({ name: 'Files', fields: [text('title', 'Title'), { key: 'body', label: 'Body', type: 'longtext' }] }).id;
  own.store.createRecords(files, Array.from({ length: 160 }, (_, n) => ({ title: `Watch book ${n}`, body: `Tuesday, round ${n}.\nThe quay was wet.\nTar ropes and a barrel ${n % 7}. Oak planks ${n % 5}. ${'Nets were mended and sails were dried. '.repeat(120)}` })), 'import');
  await own.ask(await own.open(), 'Why did the copper lantern on the wet quay fail on Tuesday, and who carried a barrel and tar ropes there afterwards?');
  const [first] = own.calls;
  const last = own.calls.at(-1)!;
  // The weaker ones are there: far more than the best few, and not more than one question may take.
  expect(new Set(spoken(first!.body).match(/Watch book \d+/g)).size).toBeGreaterThan(12);
  const records = (JSON.stringify(first!.body.input).match(/\[\d+\][^\n]*?Watch book.*?(?=\\n\[|$)/g) ?? []).join('').length;
  expect(records).toBeLessThan(ASK_CHARS * 1.2);
  const found = results(last.body);
  expect(found.length).toBeGreaterThan(2);
  // JSON around the text of a result makes it a little longer.
  expect(found.join('').length).toBeLessThan(CHAT_LOOKUPS.chars * 1.2);
  expect(spoken(last.body).length).toBeLessThan((ASK_CHARS + CHAT_LOOKUPS.chars) * 1.4);
});

test('little effort for an answer does not make OpenAI forget that nothing is kept', async () => {
  const own = await town('openai', [() => asks('openai', [search('Ines Vale')], 1), () => says('openai', 'Ines.')]);
  await own.ask(await own.open());
  for (const { body } of own.calls) expect(body).toMatchObject({ store: false, reasoning: { effort: 'low' } });
  expect(spoken(own.calls[1]!.body)).not.toContain('item_reference');
});

test('a lookup says what the person asks for and what is empty in a record it found', async () => {
  const own = await town('google', [() => asks('google', [search('Tamsin Orr')], 1), () => says('google', 'It is not recorded.')]);
  const pilots = own.store.createCollection({ name: 'Pilots', fields: [text('name', 'Name'), text('phone_no', 'Phone'), text('shoe', 'Shoe size')] }).id;
  own.store.createRecords(pilots, [{ name: 'Tamsin Orr' }], 'user');
  own.store.createRecords(pilots, Array.from({ length: 260 }, (_, n) => ({ name: `Skipper ${n}`, phone_no: `${n}`, shoe: 'Large'.repeat(40) })), 'user');
  await own.ask(await own.open(), 'What is the phone number of the one who steers the ferry?');
  const [found] = results(own.calls[1]!.body);
  expect(found).toContain('Tamsin Orr');
  expect(found!.replaceAll('\\', '')).toMatch(/nothing is recorded for "Phone" in/);
  expect(found).not.toMatch(/Shoe size|null/);
});

test('what changed in a record is told in the words of the app, in a lookup too', async () => {
  const own = await town('google', [(_, number) => asks('google', [{ name: 'record_history', input: { record: number('Mend the pier') } }], 1), () => says('google', 'It was open.')]);
  const task = own.add('default-tasks', { title: 'Mend the pier', status: 'todo', due_date: '2031-05-06', done: false });
  own.store.updateRecord(task, { ...own.store.getRecord(task).data, status: 'in_progress', due_date: '2031-05-08' });
  await own.ask(await own.open(), 'What was changed in Mend the pier?');
  const [found] = results(own.calls[1]!.body);
  expect(found).toContain('Tuesday, 6 May 2031');
  expect(found).not.toMatch(/in_progress|2031-05-0/);
});

test('a question about a tagged record sends nothing more once tags are turned off', async () => {
  const own = await town('google', [() => { own.store.setSetting('chat.page', 'false'); return asks('google', [search('Ines Vale')], 1); }, () => says('google', 'Never.')]);
  expect(code(await own.ask(await own.open(), 'Who keeps it?', () => {}, { page: { kind: 'record', id: own.lantern }, tagged: true }))).toBe('reply_stopped');
  expect(own.calls).toHaveLength(1);
});

test('a later request that finds no connection did not leave, so Usage does not count it', async () => {
  const own = await town('google', [() => asks('google', [search('Ines Vale')], 1), () => { throw Object.assign(new Error('gone'), { code: 'ENOTFOUND' }); }]);
  const ended = (await own.ask(await own.open())).at(-1);
  expect(errors(own)).toEqual([null]);
  // Nor does the message, so the cost is known.
  expect(ended).toEqual({ type: 'error', code: 'provider_error', spent: { costUsd: expect.closeTo(own.usage()[0]!.cost! / 1e9, 9) } });
});

test.each(['anthropic', 'google', 'openai'])('asking whether the message wants a change is a request without lookups (%s)', async (provider) => {
  const own = await town(provider, [() => asks(provider, [search('Ines Vale')], 1), () => says(provider, 'Ines keeps it.'), () => says(provider, '{"change":false,"offer":false,"setup":false}')], { changes: true });
  expect(code(await own.ask(await own.open()))).toBe('done');
  for (let wait = 0; own.calls.length < 3 && wait < 100; wait += 1) await Bun.sleep(10);
  const { body } = own.calls[2]!;
  expect(body.tools).toBeUndefined();
  expect(results(body)).toEqual([]);
  // The answer went to the page before, and nothing that was looked up stands in here.
  expect(spoken(body)).toContain(NEEDLE);
  expect(spoken(body)).not.toMatch(/555 0142|Copper Mill/);
});

// In both, the record is written while the model asks for the lookup: the question itself can not have brought it.
test('a lookup says nothing about possible duplicates, also when its words ask for them', async () => {
  const own = await town('google', [() => {
    own.store.createRecords(own.places, [{ title: 'Pewter anchor report A', about: 'The pewter anchor was lost.' }, { title: 'Pewter anchor reports A', about: 'The pewter anchor was lost. It was late.' }], 'user');
    return asks('google', [search('Are there duplicates of the Pewter anchor report?')], 1);
  }, () => says('google', 'Two.')]);
  await own.ask(await own.open());
  const [found] = results(own.calls[1]!.body);
  expect(found).toContain('Pewter anchor reports A');
  expect(found).not.toContain('Possible duplicates');
});

test('a record that the model has comes along with what a lookup found by its number alone', async () => {
  const own = await town('google', [() => {
    own.add(own.people, { name: 'Tamsin Orr', note: 'Polishes brass.', place: own.lantern });
    return asks('google', [search('Tamsin Orr')], 1);
  }, () => says('google', 'Yes.')]);
  await own.ask(await own.open());
  expect(spoken(own.calls[0]!.body)).toContain('Kept by Ines Vale since spring');
  const [found] = results(own.calls[1]!.body);
  expect(found).toContain('Polishes brass');
  expect(found).toContain('Harbour lantern');
  expect(found).not.toContain('Kept by Ines Vale since spring');
});
