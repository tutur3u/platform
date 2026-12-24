import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { build } from '../src/build-info';
import { observedChat } from '../src/chat/types';
import { AnswerRuns } from '../src/chat/runs';
import { ChatStore } from '../src/chat/store';
import { Eraser } from '../src/data/erase';
import { RawStore } from '../src/data/raw-store';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import type { GenerationService } from '../src/generate/service';
import { UsageStore } from '../src/usage/service';
import { ModelCatalog } from '../src/model-catalog/service';
import { memoryKeychain, temporaryHome } from './helpers';
import { changesSetup, say } from './chat-changes-setup';

const send = (thread: string, chats: ChatStore, question: string, locale?: string) => new Request(`http://localhost/api/chat/${thread}/send`, { method: 'POST',
  headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, typed: true, ...(locale && { locale }), provider: 'fixture', model: 'small', observed: observedChat(chats.detail(thread)) }) });

test('sending a message starts the reading once its answer is stored; a stopped or failed answer changes nothing', async () => {
  const s = changesSetup();
  try {
    const [mai, thread] = [s.contact('Mai'), s.chat()];
    const reply = { changes: [say('field', 'Mai', 'Organisation', 'the harbour clinic')] };
    const runs = new AnswerRuns(s.chats.erasures);
    const stopped = { describe: () => undefined, ask: async () => { runs.stop(thread); return { answer: 'Half', sources: [] }; } } as unknown as GenerationService;
    s.replies.push(reply);
    await (await dispatch(chatRoutes(s.chats, stopped, undefined, s.changes, undefined, runs), send(thread, s.chats, 'Mai now works at the harbour clinic.')) as Response).text().catch(() => '');
    const failed = { describe: () => undefined, ask: async () => { throw new Error('gone'); } } as unknown as GenerationService;
    await (await dispatch(chatRoutes(s.chats, failed, undefined, s.changes, undefined, runs), send(thread, s.chats, 'Mai now works at the harbour clinic.')) as Response).text();
    // Nobody has seen how it failed, so it would be held on.
    runs.close();
    await s.changes.idle();
    expect([s.requests.length, s.versions(mai).length]).toEqual([0, 1]);

    const fine = { describe: () => undefined, ask: async () => ({ answer: 'Good to know.', sources: [] }) } as unknown as GenerationService;
    const text = await (await dispatch(chatRoutes(s.chats, fine, undefined, s.changes), send(thread, s.chats, 'Mai now works at the harbour clinic.')) as Response).text();
    expect(text).toContain('"type":"done"');
    await s.changes.idle();
    expect(s.items(thread)).toMatchObject([{ status: 'open', reason: null }]);

    // A page that does not say that the text was typed gets a card that says so.
    s.replies.push({ changes: [say('field', 'Mai', 'Phone', '0903 123 456')] });
    const body = { question: 'Mai has the phone 0903 123 456.', provider: 'fixture', model: 'small', observed: observedChat(s.chats.detail(thread)) };
    await (await dispatch(chatRoutes(s.chats, fine, undefined, s.changes), new Request(`http://localhost/api/chat/${thread}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })) as Response).text();
    await s.changes.idle();
    expect(s.items(thread).at(-1)!.reason).toBe('pasted');
    expect(s.versions(mai)).toHaveLength(1);

    // What Ask was set to counts from the moment of sending, not from when the answer came.
    s.store.setSetting('default.ask.provider', 'fixture'); s.store.setSetting('default.ask.model', 'small');
    const slow = { describe: () => undefined, ask: async () => { s.store.setSetting('default.ask.provider', 'none'); return { answer: 'Good to know.', sources: [] }; } } as unknown as GenerationService;
    await (await dispatch(chatRoutes(s.chats, slow, undefined, s.changes), send(thread, s.chats, 'Mai has the phone 0903 123 456.')) as Response).text();
    await s.changes.idle();
    expect(s.requests).toHaveLength(2);
  } finally { s.close(); }
});

test('02/01 is a question in English and the second of January when the app is in Vietnamese', async () => {
  const s = changesSetup();
  try {
    s.store.createRecords('default-tasks', [{ title: 'Renew the van insurance' }]);
    const fine = { describe: () => undefined, ask: async () => ({ answer: 'Good.', sources: [] }) } as unknown as GenerationService;
    for (const [locale, after] of [['en', null], ['vi', '2027-01-02']] as const) {
      const thread = s.chat();
      s.replies.push({ changes: [say('field', 'Record1', 'Due date', '02/01/2027')] });
      await (await dispatch(chatRoutes(s.chats, fine, undefined, s.changes), send(thread, s.chats, 'The due date of "Renew the van insurance" is 02/01/2027.', locale)) as Response).text();
      await s.changes.idle();
      expect([locale, s.items(thread)[0]!.ops]).toMatchObject([locale, [{ fields: [{ key: 'due_date', after }] }]]);
    }
  } finally { s.close(); }
});

test('an error in the reading never breaks the answer', async () => {
  const s = changesSetup();
  try {
    const thread = s.chat();
    const fine = { describe: () => undefined, ask: async () => ({ answer: 'Good.', sources: [] }) } as unknown as GenerationService;
    s.replies.push(() => { throw new Error('broken'); });
    const text = await (await dispatch(chatRoutes(s.chats, fine, undefined, s.changes), send(thread, s.chats, 'Hoa works here')) as Response).text();
    await s.changes.idle();
    expect(text).toContain('"type":"done"');
    s.changes.answered(thread, { id: 'missing' }, s.changes.sending(true));
  } finally { s.close(); }
});

test('the app offers the routes, and deleting a record for good takes its changes along', async () => {
  const temp = temporaryHome();
  const app = openApp(temp.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const call = async (method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://localhost/api/chat-changes${path}`, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<any>;
    // Small changes at once are on in a private build and off in every other.
    expect(await call('GET', '/settings')).toEqual({ on: true, atOnce: build !== null });
    expect(await call('PUT', '/settings', { on: false })).toEqual({ on: false, atOnce: build !== null });
    await call('PUT', '/settings', { on: true });
    const chats = new ChatStore(app.store, new UsageStore(app.store.db, new ModelCatalog(temp.home)));
    const thread = chats.create({}).id;
    const turn = chats.append(thread, { question: 'Hello', answer: 'Hi', sources: [], provider: 'fixture', model: 'small' }).turns[0]!;
    const [mai, linh] = app.store.createRecords('default-contacts', [{ name: 'Mai' }, { name: 'Linh' }]).map(({ id }) => id) as [string, string];
    const item = await call('POST', `/threads/${thread}/turns/${turn.id}/act`, { ref: crypto.randomUUID(), change: { do: 'connect', from: mai, to: linh, label: 'sister' } });
    expect(item).toMatchObject({ status: 'open', records: { [mai]: { title: 'Mai' } } });
    expect(await call('POST', `/threads/${thread}/turns/${turn.id}/all`, { action: 'apply', items: [{ id: item.id, updatedAt: item.updatedAt }] })).toMatchObject([{ status: 'accepted' }]);
    expect((await call('GET', `/threads/${thread}`)).items).toHaveLength(1);
    expect(app.audit.list({}).slice(0, 2).map(({ action, entity }) => [action, entity])).toEqual([['chat.change.saved', item.id], ['chat.card.opened', item.id]]);
    const eraser = new Eraser(temp.home, app.store, new RawStore(temp.home, app.store));
    const { token } = eraser.plan(mai);
    eraser.erase(mai, { token, chats: [], backup: false });
    expect((await call('GET', `/threads/${thread}`)).items).toEqual([]);
    expect(JSON.stringify(app.store.db.query('SELECT payload, result FROM learning_items').all())).not.toContain(mai);
  } finally { app.close(); temp.cleanup(); }
});

test('finding 13: a card for somebody new goes with the record of that name, also when it was put away', async () => {
  const s = changesSetup();
  try {
    const thread = s.chat();
    const phone = (name: string) => ({ changes: [say('field', name, 'Phone', '0777 333 444')] });
    await s.send(thread, "Hoa Magnolia's phone is 0777 333 444.", phone('Hoa Magnolia'));
    await s.send(thread, "Bao's phone is 0777 333 444.", phone('Bao'));
    await s.send(thread, "Baobab's phone is 0777 333 444.", phone('Baobab'));
    s.act(thread, 'skip', undefined, 1);
    const eraser = new Eraser(s.temp.home, s.store, new RawStore(s.temp.home, s.store));
    const erase = (id: string) => { const { token } = eraser.plan(id); eraser.erase(id, { token, chats: [], backup: false }); };
    const left = () => s.items(thread).map(({ ops: [op] }) => op!.op === 'create' && op!.data.name);
    erase(s.contact('Hoa Magnolia'));
    expect(left()).toEqual(['Bao', 'Baobab']);
    // A short name counts as a whole word.
    erase(s.contact('Bao'));
    expect(left()).toEqual(['Baobab']);
    expect(JSON.stringify(s.store.db.query('SELECT payload, result FROM learning_items').all())).not.toContain('Magnolia');
  } finally { s.close(); }
});
