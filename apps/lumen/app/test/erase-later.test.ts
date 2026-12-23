import { afterEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { ChatStore } from '../src/chat/store';
import { rules } from '../src/domain/repeat-dates';
import { judged } from '../src/mind/terms';
import type { MindStatus } from '../src/mind/types';
import { kept } from '../src/mind/unchanged';
import type { Plan } from '../src/plans/types';
import { closeAll, note, start } from './erase-setup';

const WORD = 'zebrafinch';
afterEach(closeAll);

describe('kept by what was merged later', () => {
  test('every window hears what was deleted, by id and never by its words', async () => {
    const lumen = start();
    const erased = async () => (await lumen.call<MindStatus>('GET', '/api/mind/status')).erased;
    const [first, second] = [await note(lumen, `${WORD} plan`), await note(lumen, `${WORD} budget`)];
    const chat = crypto.randomUUID();
    lumen.run("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, '{\"kind\":\"all\"}', 1, 1)", chat, `About ${WORD} plan`);
    expect(await erased()).toEqual({ stamp: '', records: [], chats: [] });
    await lumen.erase(first, { chats: [chat] });
    const one = await erased();
    expect(one).toEqual({ stamp: expect.stringMatching(/./), records: [first], chats: [chat] });
    await lumen.erase(second);
    const two = await erased();
    expect(two).toMatchObject({ records: [first, second], chats: [chat] });
    expect(two.stamp).not.toBe(one.stamp);
    expect(JSON.stringify(two)).not.toContain(WORD);
  });

  test('words that quote something are not stored by a window that has not heard of the last deletion', async () => {
    const lumen = start();
    const heard = async () => (await lumen.call<MindStatus>('GET', '/api/mind/status')).erased.stamp;
    const text = `> The ${WORD} costs 40\n\nThat is too much.`;
    const save = (heard: string | undefined, as?: string, words = text) => lumen.refused('POST', '/api/mind/capture', { text: words, as, heard });
    const kinds = ['note', 'task', 'memory', 'contact', 'link'];
    const [first, second] = [await note(lumen, `${WORD} plan`), await note(lumen, `${WORD} budget`)];
    // Nothing was ever deleted: the window has nothing to hear of.
    expect(await heard()).toBe('');
    expect(await save('', 'note')).toBe('accepted');
    const [kept] = (await lumen.call<{ records: { id: string }[] }>('GET', '/api/collections/default-notes/records')).records.filter(({ id }) => ![first, second].includes(id));
    await lumen.erase(kept!.id);
    const between = await heard();
    for (const [before, id] of [['', first], [between, second]] as const) {
      await lumen.erase(id);
      for (const as of [undefined, ...kinds]) expect([as, await save(before, as)]).toEqual([as, 'quote_erased']);
    }
    expect(lumen.tables(WORD)).toEqual([]);
    // A window that never heard anything, or something else, is refused as well. A question is only told apart, and own words need no check.
    for (const other of ['', 'something else']) expect(await save(other, 'note')).toBe('quote_erased');
    expect(await lumen.call('POST', '/api/mind/capture', { text: 'Why is that?', heard: '' })).toEqual({ kind: 'ask' });
    expect(await save(undefined, 'note', 'My own words')).toBe('accepted');
    // It outlives a restart, for a window that stays open.
    const last = await heard();
    lumen.close();
    const again = start({ home: lumen.home.home, cleanup() {} });
    expect((await again.call<MindStatus>('GET', '/api/mind/status')).erased).toEqual({ stamp: last, records: [], chats: [] });
    expect(await again.refused('POST', '/api/mind/capture', { text, as: 'note', heard: between })).toBe('quote_erased');
    expect(again.tables(WORD)).toEqual([]);
    expect(await again.refused('POST', '/api/mind/capture', { text, as: 'note', heard: last })).toBe('accepted');
  });

  test('numbers and themes in memory go with the record', async () => {
    const lumen = start();
    await Promise.all(['Alpha one', 'Beta two', 'Gamma three'].map((title) => note(lumen, title)));
    const id = await note(lumen, `${WORD} plan`, `${WORD} budget`);
    await note(lumen, 'Other', `${WORD} budget`);
    const event = lumen.app.store.createRecords('default-events', [{ title: 'Rent', start_date: '2026-05-23', end_date: '2026-05-23', repeat: 'DTSTART:20260523\nRRULE:FREQ=WEEKLY' }])[0]!;
    await lumen.call('GET', '/api/mind/overview');
    await lumen.call('GET', '/api/repeats?from=2026-05-01&to=2026-06-30');
    const themes = () => JSON.stringify(kept.get(lumen.app.db)?.values.get('themes') ?? null);
    expect(themes()).toContain(WORD);
    expect([...judged.keys()].some((word) => word.toLowerCase() === WORD)).toBe(true);
    expect([...rules.keys()].join()).toContain('20260523');
    await lumen.erase(id);
    expect(kept.has(lumen.app.db)).toBe(false);
    expect(judged.size).toBe(0);
    expect(rules.size).toBe(0);
    await lumen.erase(event.id);
  });

  test('words of a chat message kept with an answered offer go with the chat, or with the record they name', async () => {
    const lumen = start();
    const id = await note(lumen, WORD);
    const chats = new ChatStore(lumen.app.store, null as never);
    const [gone, stays, removed] = [`About ${WORD}`, 'Plants', 'Rent'].map((title) => {
      const chat = crypto.randomUUID();
      lumen.run("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, '{\"kind\":\"all\"}', 1, 1)", chat, title);
      return chat;
    });
    const keys = [`${gone}:on the lunar first with a secret`, `${stays}:every monday`, `${stays}:every full moon for ${WORD}`, `${removed}:every friday`, 'deleted-before:every day'];
    await lumen.call('POST', '/api/repeats/answers', { keys });
    const left = async () => (await lumen.call<{ keys: string[] }>('GET', '/api/repeats/answers')).keys;
    chats.remove(removed!);
    expect(await left()).toEqual(keys.slice(0, 3));
    lumen.app.store.setSetting('repeats.answers', JSON.stringify(keys));
    await lumen.erase(id, { chats: [gone!] });
    expect(await left()).toEqual([`${stays}:every monday`]);
    expect(lumen.tables('secret')).toEqual([]);
  });

  test('a damaged list of answered offers does not stop the erasing', async () => {
    const lumen = start();
    const id = await note(lumen, WORD);
    lumen.app.store.setSetting('repeats.answers', '{oops');
    await lumen.erase(id);
    expect(lumen.app.store.getSetting('repeats.answers')).toBeNull();
  });

  test('the names of the person go with their own contact, and stay when another one goes', async () => {
    const lumen = start();
    const [me, other] = lumen.app.store.createRecords('default-contacts', [{ name: 'Mai Tran' }, { name: 'Lan Vo' }]);
    await note(lumen, 'Plan', `Owner: ${WORD}`);
    type Me = { record: { id: string } | null; names: string[] };
    await lumen.call('PUT', '/api/mind/identity', { record: me!.id });
    await lumen.call('PUT', '/api/mind/identity', { names: [WORD] });
    lumen.app.mind.identity.check();
    expect(lumen.tables(WORD)).toContain('mind_ideas');
    await lumen.erase(other!.id);
    expect(await lumen.call<Me>('GET', '/api/mind/identity')).toMatchObject({ record: { id: me!.id }, names: [WORD] });
    await lumen.erase(me!.id);
    expect(await lumen.call<Me>('GET', '/api/mind/identity')).toMatchObject({ record: null, names: [], result: null });
    expect(lumen.tables(WORD).filter((name) => !name.startsWith('record'))).toEqual([]);
  });

  test('a thinking summary that quotes the record goes from later answers of any chat, and the answers stay', async () => {
    const lumen = start();
    const now = Date.now();
    const thread = crypto.randomUUID();
    lumen.run("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, 'Plants', '{\"kind\":\"all\"}', ?, ?)", thread, now - 90_000, now);
    const turn = (seq: number, at: number, activity: string | null) =>
      lumen.run("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at, activity) VALUES (?, ?, ?, 'Q', ?, '[]', 'p', 'm', ?, ?)",
        `turn-${seq}`, thread, seq, `Answer ${seq}`, at, activity);
    const thought = (summary: string) => JSON.stringify({ mode: 'summary', steps: [], summary, reasoningTokens: 7 });
    // The chat is older than the record and went on after it.
    turn(1, now - 90_000, thought('Before the record'));
    const id = await note(lumen, 'Plan nobody names', `The ${WORD} costs 40`);
    turn(2, Date.now() + 5, thought(`It says the ${WORD} costs 40`));
    turn(3, Date.now() + 6, null);
    turn(4, Date.now() + 7, JSON.stringify({ mode: 'standard', steps: [] }));
    expect(await lumen.plan(id)).toMatchObject({ thoughts: 1, chats: [] });
    await lumen.erase(id);
    expect(lumen.tables(WORD)).toEqual([]);
    const rows = lumen.app.db.query('SELECT answer, activity FROM chat_turns ORDER BY seq').all() as { answer: string; activity: string | null }[];
    expect(rows.map((row) => [row.answer, JSON.parse(row.activity ?? 'null')])).toEqual([
      ['Answer 1', { mode: 'summary', steps: [], summary: 'Before the record', reasoningTokens: 7 }],
      ['Answer 2', { mode: 'summary', steps: [], reasoningTokens: 7 }], ['Answer 3', null], ['Answer 4', { mode: 'standard', steps: [] }]]);
  });
});
