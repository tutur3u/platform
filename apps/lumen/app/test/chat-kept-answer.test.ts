import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ChatDetail } from '../src/chat/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => {
  data = temporaryHome();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
});
afterEach(() => { app.close(); data.cleanup(); });

const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`,
  { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })) as T;
const start = async () => (await call<{ id: string }>('POST', '/api/chat', {})).id;
const read = (id: string) => call<ChatDetail>('GET', `/api/chat/${id}`);
const latest = async (id: string) => {
  const last = (await read(id)).turns.at(-1);
  return last ? { id: last.id, createdAt: last.createdAt } : null;
};
const one = { question: 'When does the harbour open?', answer: 'At six.', model: 'one' };
const keep = (id: string, more: object) => call<{ ok: true }>('POST', `/api/chat/${id}/kept`, { ...one, ...more });
const said = async (id: string) => (await read(id)).turns.map(({ question, answer }) => [question, answer]);

test('an answer of the desktop app is kept like any other, under one name, and nothing is learned from it', async () => {
  const id = await start();
  expect(await keep(id, { latest: null })).toEqual({ ok: true });
  const { turns, thread } = await read(id);
  expect(turns).toMatchObject([{ ...one, provider: 'rmit-val', sources: [] }]);
  expect(thread.title).toContain('harbour');
  expect(app.db.query('SELECT provider, learning_mode AS learning FROM chat_turns WHERE thread_id = ?').all(id)).toEqual([{ provider: 'rmit-val', learning: 'off' }]);
});

test('the same answer given twice stands once', async () => {
  const id = await start();
  await keep(id, { latest: null });
  expect(await keep(id, { latest: null })).toEqual({ ok: true });
  expect(await said(id)).toEqual([[one.question, one.answer]]);
  // Asked again on purpose, it is a message of its own.
  await keep(id, { latest: await latest(id) });
  expect((await said(id)).length).toBe(2);
});

test('an answer takes the place of a message only while nothing came after what was seen', async () => {
  const id = await start();
  await keep(id, { latest: null });
  const seen = (await latest(id))!;
  await keep(id, { answer: 'At seven.', replace: seen.id, latest: seen });
  expect(await said(id)).toEqual([[one.question, 'At seven.']]);
  const before = (await latest(id))!;
  await keep(id, { question: 'And on Sunday?', latest: before });
  await expect(keep(id, { answer: 'At eight.', replace: before.id, latest: before })).rejects.toMatchObject({ code: 'chat_stale' });
  expect(await said(id)).toEqual([[one.question, 'At seven.'], ['And on Sunday?', 'At six.']]);
  // Without a place to take, it goes to the end and nothing is lost.
  await keep(id, { question: 'And today?', latest: before });
  expect((await said(id)).at(-1)).toEqual(['And today?', 'At six.']);
});

test('nothing else is taken', async () => {
  const id = await start();
  for (const more of [{ provider: 'google' }, { sources: [] }, { answer: ' ' }, { question: '' }, { question: 'a'.repeat(20_001) }, { model: '../x' }, { latest: undefined }])
    await expect(keep(id, { latest: null, ...more })).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(keep('11111111-1111-4111-8111-111111111111', { latest: null })).rejects.toMatchObject({ code: 'not_found' });
  expect(await said(id)).toEqual([]);
});
