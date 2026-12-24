import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { HistoryStore } from '../src/data/history';
import { MAY_BE_HIDDEN } from '../src/data/mail-notes';
import type { LumenError } from '../src/errors';
import type { RecordFacts } from '../src/facts/types';
import { asWritten } from '../src/secrets/hidden';
import { dispatch } from '../src/server/router';
import { closeAll, open, WIRE } from './fixtures/answer-wire';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); closeAll(); });

type App = ReturnType<typeof openApp>;
const send = (app: App, method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
}));
const call = <T>(app: App, method: string, path: string, body?: unknown) => send(app, method, path, body) as Promise<T>;
const refused = async (work: () => unknown) => { try { await work(); } catch (error) { return (error as LumenError).code; } return 'saved'; };
function start() {
  const temp = temporaryHome();
  const app = openApp(temp.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanups.push(() => { app.close(); temp.cleanup(); });
  return app;
}

test('taking back files that were read again asks before the first of them, and then takes back all', async () => {
  const app = start();
  const history = new HistoryStore(app.store);
  const items = ['Old one', 'Old two [redacted]', 'Old three'].map((body, index) => {
    const { id } = asWritten(() => app.store.createRecords('default-notes', [{ title: `File ${index}`, body }]))[0]!;
    const version = history.latest(id)!.id;
    app.store.updateRecord(id, { title: `File ${index}`, body: `New ${index}` });
    return { record: id, version, expect: history.latest(id)!.id };
  });
  const bodies = () => items.map(({ record }) => app.store.getRecord(record).data.body);
  const looks = (some: typeof items) => call(app, 'POST', '/api/read-again/undo/look', { items: some });
  expect([await looks(items), await looks([items[0]!, items[2]!])]).toEqual([{ asks: true }, { asks: false }]);
  expect(await refused(() => call(app, 'POST', '/api/read-again/undo', { items }))).toBe('restore_hidden');
  expect(bodies()).toEqual(['New 0', 'New 1', 'New 2']);
  expect(await call<object>(app, 'POST', '/api/read-again/undo?hidden=yes', { items })).toEqual({ back: 3, lost: 0 });
  expect(bodies()).toEqual(['Old one', 'Old two [redacted]', 'Old three']);
  // Changed since, so none of them would go back and there is nothing to ask.
  expect(await looks(items)).toEqual({ asks: false });
});

test('taking back a suggested action asks too', async () => {
  const app = start();
  const [contact] = asWritten(() => app.store.createRecords('default-contacts', [{ name: 'Mara', phone: 'Door [redacted]' }]));
  const path = `/api/records/${contact!.id}/guidance`;
  const { undo } = await call<{ undo: object }>(app, 'POST', `${path}/apply`, { do: 'set', record: contact!.id, field: 'phone', value: '555 0144' });
  const phone = () => app.store.getRecord(contact!.id).data.phone;
  expect(await refused(() => call(app, 'POST', `${path}/undo`, undo))).toBe('restore_hidden');
  expect(phone()).toBe('555 0144');
  await call(app, 'POST', `${path}/undo?hidden=yes`, undo);
  expect(phone()).toBe('Door [redacted]');
});

// In an email the words can also stand far behind in a line that may be hidden. Then the model gets that part with its mark.
test.each([['a new text', '', ''], ['a part of an email that may be hidden', `Hello\n${MAY_BE_HIDDEN} ${'word '.repeat(1_000)}`, `${MAY_BE_HIDDEN} `]])('%s that says the words suggests no value for a fact', async (_, before, begins) => {
  const app = start();
  const sent: string[] = [];
  const says = ['[redacted]', 'the old mill'];
  (app.generation as unknown as { workspaceText: unknown }).workspaceText = async ({ system, prompt }: { system: string; prompt: string }) => {
    if (!system.startsWith('You compare new texts')) return { text: '{"summary":"x","questions":[],"steps":[],"suggestions":[]}', model: 'test' };
    const texts = prompt.split('\n\nTexts:\n')[1]!.split('\n').map((line) => JSON.parse(line) as { n: number; text: string });
    sent.push(...texts.map(({ text }) => text));
    const items = says.flatMap((value) => texts.filter(({ text }) => text.includes(value)).map(({ n }) => ({ text: n, fact: 1, says: 'changed', value, date: '', quote: `The Harbour opening moves to ${value} from 2027-02.` })));
    return { text: JSON.stringify({ items }), model: 'model-test' };
  };
  app.store.setSetting('default.ask.provider', 'google');
  app.store.setSetting('default.ask.model', 'gemini-test');
  app.mind.configure({ ai: true });
  const [record] = app.store.createRecords('default-tasks', [{ title: 'Harbour opening', status: 'todo' }]);
  await call(app, 'POST', `/api/records/${record!.id}/facts`, { label: 'Venue', value: 'Town hall' });
  const suggested = async (value: string) => {
    await Bun.sleep(3);
    asWritten(() => app.store.createRecords('default-notes', [{ title: 'Call with Lena', body: `${before}The Harbour opening moves to ${value} from 2027-02.` }]));
    await app.mind.run(true);
    return (await call<RecordFacts>(app, 'GET', `/api/records/${record!.id}/facts`)).suggestions.map((item) => item.value);
  };
  expect(await suggested(says[0]!)).toEqual([]);
  // The same with another place is suggested, so nothing else held it back.
  expect(await suggested(says[1]!)).toEqual([says[1]!]);
  expect(sent.map((text) => [text.slice(0, begins.length), text.includes('Hello')])).toEqual([[begins, false], [begins, false]]);
});

test('entries that a model makes are left out when they say the words, one by one', async () => {
  const records = [{ title: 'One', body: 'A lamp.', tags: 'a' }, { title: 'Two', body: 'Its key is [redacted].', tags: 'a' }];
  const { app } = await open('openai', () => Response.json(WIRE.openai!.whole(JSON.stringify({ records }))));
  const body = { provider: 'openai', model: WIRE.openai!.model, instruction: 'Two notes', count: 2 };
  const made = await call<{ records: { data: { title: string } }[]; skipped: number }>(app, 'POST', '/api/collections/default-notes/generate', body);
  expect([made.records.map(({ data }) => data.title), made.skipped]).toEqual([['One'], 1]);

  // The same while they are shown one after the other.
  const { start, text, end } = WIRE.openai!;
  const events = [...start, text(JSON.stringify({ records })), ...end].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
  const { app: other } = await open('openai', () => new Response(events, { headers: { 'content-type': 'text/event-stream' } }));
  const lines = (await (await send(other, 'POST', '/api/collections/default-notes/generate/stream', body) as Response).text()).trim().split('\n').map((line) => JSON.parse(line) as { type: string; index?: number });
  expect(lines.map(({ type, index }) => [type, index])).toEqual([['started', undefined], ['record', 0], ['skipped', 1], ['done', undefined]]);
});
