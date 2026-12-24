// Models that look things up themselves, and the plan card, go by the same choice as the answer of a limited chat.
import { afterEach, describe, expect, test } from 'bun:test';
import { linkedYes } from '../src/chat/linked-choice';
import type { ChatActivity } from '../src/chat/types';
import { AT_ONCE } from '../src/chat/runs';
import { asks, results, says, spoken } from './fixtures/lookup-wire';
import { cleanUp, code, search, town } from './fixtures/lookup-town';
import { NO_YES, planChat, planReply } from './plan-card-setup';

afterEach(cleanUp);
const provider = 'anthropic';
const OUT = /Ines Vale|rye at dawn|555 0142|People/;
const ASKED = 'What is the Copper Mill, and where does the harbour lantern stand?';

/** Fills every place for online answers, so that the next question waits. */
const hold = () => {
  let free = () => {};
  const ready = new Promise<void>((resolve) => { free = resolve; });
  return { free: () => free(), reply: async () => { await ready; return says(provider, 'Done.'); } };
};

describe('a lookup in a limited chat', () => {
  const linkedText = (own: Awaited<ReturnType<typeof town>>) => {
    own.store.updateRecord(own.mill, { title: 'Copper Mill', about: 'A bakery beside the canal, run by [[Ines Vale]].' });
    own.store.updateRecord(own.lantern, { title: 'Harbour lantern', about: 'Kept by [[Ines Vale]] on the quay.' });
  };

  test('gives no title, value or connection of a record outside, and the person is told that there is one', async () => {
    const own = await town(provider, [
      () => asks(provider, [search('Copper Mill bakery'), search('Harbour lantern quay')], 1),
      (_, number) => { const record = number('Copper Mill'); return asks(provider, [{ name: 'open_record', input: { record } }, { name: 'linked_records', input: { record } }, { name: 'record_history', input: { record } }], 2); },
      (_, number) => says(provider, `A bakery [${number('Copper Mill')}].`),
      () => says(provider, 'A bakery.'),
    ]);
    linkedText(own);
    const chat = await own.open({ kind: 'collections', ids: [own.places] });
    expect(code(await own.ask(chat, ASKED))).toBe('done');
    expect(own.calls).toHaveLength(3);
    expect(results(own.calls[2]!.body).join('\n')).toContain('beside the canal');
    const [turn] = (await own.detail(chat)).turns;
    expect(turn!.activity!.elsewhere).toEqual({ [own.people]: 1 });
    const { given } = JSON.parse((own.app.db.query('SELECT activity FROM chat_turns WHERE thread_id = ?').get(chat) as { activity: string }).activity) as ChatActivity;
    expect(given!.within).toEqual([own.places]);
    // That answer goes along with the next question, as nothing from outside was there.
    expect(code(await own.ask(chat, 'Shorter?'))).toBe('done');
    expect(spoken(own.calls[3]!.body)).toContain('A bakery [');
    for (const { body } of own.calls) expect(spoken(body)).not.toMatch(OUT);
  });

  test('stops when linked records are left out between two requests of one answer', async () => {
    let chat = '';
    const own = await town(provider, [async () => { await own.request(`/api/chat/${chat}`, { linked: false }, 'PATCH'); return asks(provider, [search('Copper Mill bakery')], 1); }, () => says(provider, 'Never.')]);
    linkedText(own);
    chat = await own.open({ kind: 'collections', ids: [own.places] });
    await own.request(`/api/chat/${chat}`, { linked: true }, 'PATCH');
    // One request had left already, so this is not the code for a question that was never sent.
    expect(code(await own.ask(chat, ASKED))).toBe('reply_stopped');
    expect(own.calls).toHaveLength(1);
    expect(spoken(own.calls[0]!.body)).toContain('Ines Vale');
    expect((await own.detail(chat)).turns).toEqual([]);
  });

  test.each([['included', false, [true]], ['left out and included again', true, [false, true]], ['nothing', true, []]] as const)('of a question that waited, with linked records %s meanwhile', async (_name, before, meanwhile) => {
    const held = hold();
    const own = await town(provider, [held.reply, held.reply, held.reply, () => asks(provider, [search('Copper Mill bakery')], 1), () => says(provider, 'A bakery.')]);
    linkedText(own);
    const others = [];
    for (let n = 0; n < AT_ONCE.online; n += 1) others.push(own.ask(await own.open(), 'Hello?'));
    for (let tries = 0; tries < 500 && own.calls.length < AT_ONCE.online; tries += 1) await Bun.sleep(5);
    const chat = await own.open({ kind: 'collections', ids: [own.places] });
    if (before) await own.request(`/api/chat/${chat}`, { linked: true }, 'PATCH');
    let waits = () => {};
    const waiting = new Promise<void>((resolve) => { waits = resolve; });
    const asked = own.ask(chat, ASKED, (event) => { if ((event as { type: string }).type === 'waiting') waits(); });
    await waiting;
    for (const linked of meanwhile) await own.request(`/api/chat/${chat}`, { linked }, 'PATCH');
    expect(own.calls).toHaveLength(AT_ONCE.online);
    held.free();
    expect(code(await asked)).toBe('done');
    await Promise.all(others);
    expect(own.calls).toHaveLength(AT_ONCE.online + 2);
    const sent = own.calls.slice(AT_ONCE.online).map(({ body }) => spoken(body)).join('\n');
    expect(sent).toContain('Copper Mill');
    if (meanwhile.length) expect(sent).not.toMatch(OUT); else expect(sent).toContain('Ines Vale');
  }, 30_000);

  test('goes on without them when they are included between two requests', async () => {
    let chat = '';
    const own = await town(provider, [async () => { await own.request(`/api/chat/${chat}`, { linked: true }, 'PATCH'); return asks(provider, [search('Copper Mill bakery')], 1); }, () => says(provider, 'A bakery.')]);
    linkedText(own);
    chat = await own.open({ kind: 'collections', ids: [own.places] });
    expect(code(await own.ask(chat, ASKED))).toBe('done');
    expect(own.calls).toHaveLength(2);
    for (const { body } of own.calls) expect(spoken(body)).not.toMatch(OUT);
  });
});

test('the plan card gets no older answer that had more than the datasets of the chat, and no title of a record outside', async () => {
  const at = planChat();
  try {
    const house = at.task('Walnut House');
    const mai = at.contact('Mai Tran', { note: 'Lives near [[Walnut House]].' });
    const chat = at.chat({ kind: 'collections', ids: ['default-contacts'] });
    const question = { message: 'question', agrees: false, changes: [] };
    const request = { message: 'request', agrees: false, changes: [] };
    const phone = (number: string) => planReply([{ do: 'edit', record: '1', field: 'Phone', value: number }]);
    at.chats.update(chat, { linked: true });
    await at.talk(chat, 'Where does Mai Tran live?', [question, '{"change":false}'], { answer: 'Mai Tran [1] lives at the Walnut House, for 4711 a month.', used: [mai], given: [mai, house] });
    at.chats.update(chat, { linked: false });
    // No answer is left that it could agree to, so the short question about that is not asked.
    const { asked } = await at.talk(chat, 'Set the phone of Mai Tran to 555 0100 and note it', [request, phone('555 0100')], { answer: 'Fine.', used: [mai] });
    expect(asked.join('\n')).toContain('Lives near');
    expect(asked.join('\n')).toContain('Where does Mai Tran live?');
    expect(asked.join('\n')).not.toMatch(/Walnut|4711/);
    expect(at.plan(chat)!.steps).toMatchObject([{ recordId: mai }]);
    // With linked records included it has both again.
    at.chats.update(chat, { linked: true });
    const again = await at.talk(chat, 'Set the phone of Mai Tran to 555 0177 and note it', [request, NO_YES, phone('555 0177')], { answer: 'Fine.', used: [mai] });
    expect(again.asked.join('\n')).toMatch(/\[\[Walnut House\]\]/);
    expect(again.asked.join('\n')).toContain('4711');
  } finally { at.close(); }
});

test('the plan card goes by the choice its message was sent with, when that waited', async () => {
  const at = planChat();
  try {
    at.task('Walnut House');
    const mai = at.contact('Mai Tran', { note: 'Lives near [[Walnut House]].' });
    const replies = [{ message: 'request', agrees: false, changes: [] }, planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }])];
    const given = { at: Date.now(), edges: 0, named: [], start: null, records: [{ id: mai, version: at.versions(mai)[0]!.id }], within: ['default-contacts'] };
    for (const [then, again] of [[false, false], [true, false], [true, true]]) {
      const chat = at.chat({ kind: 'collections', ids: ['default-contacts'] });
      if (then) at.chats.update(chat, { linked: true });
      const linkedThen = linkedYes(at.store, chat);
      if (again) at.chats.update(chat, { linked: false });
      at.chats.update(chat, { linked: true });
      const { asked } = await at.talk(chat, 'Set the phone of Mai Tran to 555 0100 and note it', replies, { answer: 'Fine.', used: [mai], activity: { given }, linkedThen });
      expect(asked).toHaveLength(2);
      expect(asked[1]).toContain('Lives near');
      expect(asked.join('\n').includes('Walnut House')).toBe(then! && !again);
      expect(at.plan(chat)).toBeDefined();
    }
  } finally { at.close(); }
});

test('a plan card request that still waits does not leave when linked records are left out meanwhile', async () => {
  const at = planChat();
  try {
    at.task('Walnut House');
    const mai = at.contact('Mai Tran', { note: 'Lives near [[Walnut House]].' });
    const replies = [{ message: 'request', agrees: false, changes: [] }, planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }])];
    // This answer had nothing from outside, so leaving them out changes nothing about it.
    const given = { at: Date.now(), edges: 0, named: [], start: null, records: [{ id: mai, version: at.versions(mai)[0]!.id }], within: ['default-contacts'] };
    // The first request reads only the message, the second asks about datasets, the third has the records.
    for (const stopped of [undefined, 2, 3]) {
      const chat = at.chat({ kind: 'collections', ids: ['default-contacts'] });
      at.chats.update(chat, { linked: true });
      let waited = 0;
      at.waiting.work = () => { waited += 1; if (waited === stopped) at.chats.update(chat, { linked: false }); };
      const { asked } = await at.talk(chat, 'Set the phone of Mai Tran to 555 0100 and note it', replies, { answer: 'Fine.', used: [mai], activity: { given } });
      expect(waited).toBe(stopped ?? 3);
      expect(asked).toHaveLength(stopped ? 1 : 2);
      expect(asked.join('\n').includes('[[Walnut House]]')).toBe(!stopped);
      expect(at.plan(chat) === undefined).toBe(Boolean(stopped));
    }
  } finally { at.close(); }
});
