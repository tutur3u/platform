import { afterEach, describe, expect, test } from 'bun:test';
import { observedChat } from '../src/chat/types';
import { ChatStore } from '../src/chat/store';
import type { ChangeItem } from '../src/chat-changes/types';
import { ModelCatalog } from '../src/model-catalog/service';
import { dispatch } from '../src/server/router';
import { MEASURED } from '../src/plan-card/types';
import { UsageStore } from '../src/usage/service';
import { say } from './chat-changes-setup';
import { closeAll, open, PROVIDERS, settled, wire, WIRE } from './fixtures/answer-wire';
import { temporaryHome } from './helpers';

afterEach(closeAll);

/** The providers that would keep a request unless they are told not to. */
const SAVES = ['openai', 'google'];
const TYPED = 'Mai now works at the harbour clinic.';
const QUOTE = 'the kiln needs a new door';
/** One of each thing that is near a question and that no reader of the message may get. */
const NEAR = { record: 'Lives above the bakery', page: 'Only on the open page', earlier: 'Asked before in this chat', earlierAnswer: 'Answered before in this chat', recalled: 'Told in another chat', answer: 'She likes it there' };
type Body = Record<string, unknown>;

const strings = (value: unknown): string[] => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
const isReading = (body: Body) => strings(body).some((text) => text.startsWith('Datasets and their fields:'));

/** Asks one question with everything around it that an answer can use: an open page, a quote, this chat and another one. */
async function ask(provider: string) {
  const { app, calls, detail } = await open(provider, (init) => {
    const body = JSON.parse(String(init.body)) as Body;
    if (isReading(body)) return Response.json(WIRE[provider]!.whole(JSON.stringify({ message: 'fact', agrees: false, changes: [say('field', 'Mai', 'Organisation', 'the harbour clinic')] })));
    const pretend = wire(provider);
    pretend.start();
    pretend.say(NEAR.answer);
    pretend.end();
    return pretend.response();
  });
  const call = (method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test${path}`, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<any>;
  const { home, cleanup } = temporaryHome();
  const chats = new ChatStore(app.store, new UsageStore(app.db, new ModelCatalog(home)));
  cleanup();
  const mai = app.store.createRecords('default-contacts', [{ name: 'Mai', note: NEAR.record }])[0]!.id;
  const page = app.store.createRecords('default-notes', [{ title: 'Kiln', body: NEAR.page }])[0]!.id;
  app.store.setSetting('mind.recall', 'true');
  const before = { sources: [], provider: 'fixture', model: 'small' };
  chats.append(chats.create({}).id, { question: 'Where does Mai work, at the harbour clinic?', answer: NEAR.recalled, ...before });
  const { id } = (await detail()).thread;
  chats.append(id, { question: NEAR.earlier, answer: NEAR.earlierAnswer, ...before });
  // What the request cost counts for the day, here and for all projects together, and that is all that is new among the settings.
  const settings = (name: string) => name === 'meta' ? " WHERE key NOT IN ('setting.mind.spent', 'setting.ai.everywhere.spent')" : '';
  const tables = () => Object.fromEntries((app.db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'").all() as { name: string }[])
    .map(({ name }) => [name, JSON.stringify(app.db.query(`SELECT * FROM "${name}"${settings(name)}`).all())]));
  const stood = tables();
  const response = await call('POST', `/api/chat/${id}/send`, { question: `> ${QUOTE}\n\n${TYPED}`, typed: true, provider, model: WIRE[provider]!.model, page: { kind: 'record', id: page }, observed: observedChat(await detail()) }) as unknown as Response;
  expect(await response.text()).toContain('"type":"done"');
  const items = async () => (await call('GET', `/api/chat-changes/threads/${id}`)).items as ChangeItem[];
  let cards: ChangeItem[] = [];
  for (let turn = 0; turn < 200 && !cards.length; turn += 1) { await settled(() => calls.length > 1); cards = await items(); }
  const changed = () => { const now = tables(); return Object.keys(now).filter((name) => now[name] !== stood[name]).sort(); };
  return { app, call, calls: calls.map(({ body }) => body), mai, id, cards, changed };
}

describe('the request that looks for changes after an answer', () => {
  test.each(PROVIDERS)('asks the provider to keep nothing, like the question before it (%s)', async (provider) => {
    const { calls } = await ask(provider);
    // The answer, the single change and, for a maker that was measured with them, the plan.
    expect(calls.map(isReading)).toEqual(MEASURED.includes(provider) ? [false, true, true] : [false, true]);
    for (const body of calls) {
      if (SAVES.includes(provider)) expect(body.store).toBe(false);
      else expect(body).not.toHaveProperty('store');
      expect(body).not.toHaveProperty('previous_response_id');
      expect(body).not.toHaveProperty('conversation');
    }
  });

  test.each(PROVIDERS)('holds what the person typed and the names of datasets and fields, and nothing around it (%s)', async (provider) => {
    const { app, calls: [question, reading] } = await ask(provider);
    // All of it was there to be taken along: the question itself had it.
    const { answer, ...asked } = NEAR;
    for (const text of [...Object.values(asked), QUOTE]) expect(JSON.stringify(question)).toContain(text);
    for (const text of [...Object.values(asked), answer, QUOTE, 'Kiln', 'Willow']) expect(JSON.stringify(reading)).not.toContain(text);

    const [prompt, ...more] = strings(reading).filter((text) => text.includes('harbour'));
    expect(more).toEqual([]);
    const [datasets, message] = prompt!.split('\n\nMessage:\n');
    expect(JSON.parse(message!)).toBe(TYPED);
    const names = new Set(app.store.listCollections().flatMap(({ name, fields }) => [name, ...fields.flatMap(({ label, options }) => [label, ...(options ?? [])])]));
    const said = [...datasets!.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(([text]) => JSON.parse(text) as string);
    expect(said.length).toBeGreaterThan(3);
    expect(said.filter((name) => !names.has(name))).toEqual([]);
  });

  test.each(SAVES)('leaves every record as it was until Save is pressed (%s)', async (provider) => {
    const { app, call, mai, id, cards: [card, ...more], changed } = await ask(provider);
    expect(more).toEqual([]);
    expect(card).toMatchObject({ status: 'open' });
    // The answer, its cost, its line in the history and the card that asks. No record, version, connection or fact.
    expect(changed()).toEqual(['ai_usage', 'audit_events', 'chat_threads', 'chat_turns', 'learning_items', 'sqlite_sequence', 'usage_daily']);
    const history = () => app.audit.list({}).map(({ action }) => action).filter((action) => action.startsWith('chat.'));
    expect(history()).toEqual(['chat.answer']);
    expect(app.store.getRecord(mai).data.organisation ?? null).toBeNull();
    await call('POST', `/api/chat-changes/threads/${id}/items/${card!.id}/apply`, { updatedAt: card!.updatedAt });
    expect(app.store.getRecord(mai).data.organisation).toBe('harbour clinic');
    expect(changed()).toContain('record_versions');
    expect(history()).toContain('chat.change.saved');
  });
});
