// What the clean-up in Settings says about chats that somebody pinned, renamed or archived before it deletes them.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { RetentionPreview } from '../src/insights/retention-types';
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
/** A chat that was last used long ago, called by its first question as Lumen does it. */
function old(id: string, question: string, title = question.slice(0, 72)) {
  app.db.query("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, '{\"kind\":\"all\"}', 1, 5)").run(id, title);
  app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, ?, 'Yes.', '[]', 'here', 'small', 1)").run(`${id}-1`, id, question);
}
const preview = () => call<RetentionPreview>('POST', '/api/retention/preview', { category: 'chat', keep: 30 });
const confirm = (token: string) => call<{ removed: number }>('POST', `/api/retention/${token}/confirm`, { confirm: true });
const left = () => (app.db.query('SELECT id FROM chat_threads ORDER BY id').all() as { id: string }[]).map(({ id }) => id);

test('the clean-up names the chats that were pinned, renamed or archived, and deletes them only after that', async () => {
  old('a', 'Which clinics are there?');
  old('b', `Where is ${'the long way '.repeat(9)}?`);
  old('c', 'Which clinics are there?', 'Which clinics are there? (2)');
  expect(await preview()).toMatchObject({ remove: 3 });
  expect(await preview()).not.toHaveProperty('marked');

  await call('PATCH', '/api/chat/a', { title: 'Harbour' });
  await call('PATCH', '/api/chat/b', { pinned: true });
  old('d', 'Which beds are free?');
  await call('PATCH', '/api/chat/d', { archived: true });
  const seen = await preview();
  expect(seen).toMatchObject({ remove: 4 });
  expect(seen.marked?.map((title) => title.slice(0, 12)).sort()).toEqual(['Harbour', 'Where is the', 'Which beds a']);
  expect((await confirm(seen.token)).removed).toBe(4);
  expect(left()).toEqual([]);
});

test('a chat that was pinned, renamed or archived after the count was shown is not deleted by it', async () => {
  old('a', 'Which clinics are there?');
  for (const change of [{ pinned: true }, { title: 'Harbour' }, { archived: true }]) {
    const { token } = await preview();
    await call('PATCH', '/api/chat/a', change);
    await expect(confirm(token)).rejects.toMatchObject({ code: 'retention_changed' });
    expect(left()).toEqual(['a']);
    await call('PATCH', '/api/chat/a', { pinned: false, title: 'Which clinics are there?', archived: false });
  }
});
