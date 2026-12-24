import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { AuditEvent } from '../src/audit/store';
import type { ErasePlan } from '../src/data/erase-types';
import { databasePath } from '../src/paths';
import { backUpDatabase, backupsPath, restoreUpgradeDatabase } from '../src/db/upgrade-backup';
import { LumenError } from '../src/errors';
import type { RetentionPreview } from '../src/insights/retention-types';
import type { SavedPlan } from '../src/plan-card/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain } from './helpers';
import { NO_YES, planChat, planReply } from './plan-card-setup';
import { join } from 'node:path';

const request = { message: 'request', agrees: false, changes: [] };
/** The whole app on a data folder that has one saved plan in it, and one more that is still open. */
async function withSaved(work: (at: { mai: string; chat: string; id: string; home: string; start: () => ReturnType<typeof running> }) => Promise<void>) {
  const at = planChat();
  try {
    const mai = at.contact('Mai Tran');
    const chat = at.chat();
    const reply = (note: string) => planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }, { do: 'edit', record: '1', field: 'Note', value: note }]);
    await at.talk(chat, 'Set her phone to 555 0100 and her note to likes tea', [request, reply('likes tea')], { used: [mai] });
    const { id } = at.act(at.plan(chat)!, 'apply');
    await at.talk(chat, 'Set her phone to 555 0100 and her note to zebrafinch', [request, NO_YES, reply('zebrafinch')], { used: [mai] });
    at.store.db.query('VACUUM INTO ?').run(databasePath(at.temp.home));
    await work({ mai, chat, id, home: at.temp.home, start: () => running(at.temp.home) });
  } finally { at.close(); }
}
function running(home: string) {
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await dispatch(app.routes, new Request(`http://localhost${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }));
    return (response instanceof Response ? await response.json() : response) as T;
  };
  const saved = async () => (await call<SavedPlan[]>('GET', '/api/chat-changes/saved')).map(({ id }) => id);
  const done = async () => (await call<{ events: AuditEvent[] }>('GET', '/api/audit')).events.filter(({ action }) => action.startsWith('chat.') || action.includes('/chat-changes/')).map(({ action, entity, outcome }) => [action, entity, outcome]).toReversed();
  const refused = async (method: string, path: string, body?: unknown) => { try { await call(method, path, body); return 'accepted'; } catch (error) { if (error instanceof LumenError) return error.code; throw error; } };
  return { app, call, saved, done, refused };
}
const receipts = ({ app }: ReturnType<typeof running>) => (app.db.query("SELECT count(*) AS n FROM meta WHERE key LIKE '%plan.saved%'").get() as { n: number }).n;

test('Undo in Activity works without the chat, writes one line, and a second press writes nothing', async () => {
  await withSaved(async ({ mai, chat, id, start }) => {
    const lumen = start();
    try {
      await lumen.call('DELETE', `/api/chat/${chat}`);
      expect(await lumen.call<SavedPlan[]>('GET', '/api/chat-changes/saved')).toMatchObject([{ id, steps: 2, records: [{ id: mai, title: 'Mai Tran' }] }]);
      expect(await lumen.call<SavedPlan[]>('POST', `/api/chat-changes/saved/${id}/undo`)).toEqual([]);
      expect(lumen.app.db.query("SELECT json_extract(data, '$.phone') AS phone FROM records WHERE id = ?").get(mai)).toEqual({ phone: null });
      expect(await lumen.refused('POST', `/api/chat-changes/saved/${id}/undo`)).toBe('accepted');
      expect(await lumen.refused('POST', '/api/chat-changes/saved/nothing/undo')).toBe('not_found');
      expect(await lumen.done()).toEqual([['chat.change.undone', id, 'accepted'], ['POST /api/chat-changes/saved/:id/undo', 'nothing', 'not_found']]);
    } finally { lumen.app.close(); }
  });
}, 30_000);

test('a card in the chat is saved and taken back over the same addresses the app uses', async () => {
  await withSaved(async ({ chat, start }) => {
    const lumen = start();
    try {
      const { plans } = await lumen.call<{ plans: { id: string; status: string; updatedAt: number; steps: { id: string }[] }[] }>('GET', `/api/chat-changes/threads/${chat}`);
      const open = plans.find(({ status }) => status === 'open')!;
      const saved = await lumen.call<typeof open>('POST', `/api/chat-changes/threads/${chat}/plans/${open.id}/apply`, { updatedAt: open.updatedAt, steps: open.steps.map(({ id }) => id) });
      expect(saved.status).toBe('accepted');
      expect((await lumen.call<typeof open>('POST', `/api/chat-changes/threads/${chat}/plans/${open.id}/undo`, { updatedAt: saved.updatedAt })).status).toBe('undone');
      expect(await lumen.done()).toEqual([['chat.change.saved', open.id, 'accepted'], ['chat.change.undone', open.id, 'accepted']]);
    } finally { lumen.app.close(); }
  });
}, 30_000);

test('deleting the record for good takes the receipt and every card that quotes it', async () => {
  await withSaved(async ({ mai, start }) => {
    const lumen = start();
    try {
      expect(receipts(lumen)).toBe(1);
      await lumen.call('DELETE', `/api/records/${mai}`);
      const { token } = await lumen.call<ErasePlan>('GET', `/api/records/${mai}/erase`);
      await lumen.call('POST', `/api/records/${mai}/erase`, { token, confirm: true });
      expect([receipts(lumen), await lumen.saved()]).toEqual([0, []]);
      // Its words are nowhere on a card either, saved or open.
      expect(lumen.app.db.query("SELECT payload, result FROM learning_items WHERE payload LIKE '%zebrafinch%' OR payload LIKE '%likes tea%' OR result LIKE '%likes tea%'").all()).toEqual([]);
    } finally { lumen.app.close(); }
  });
}, 30_000);

test('a deletion for good in an older version is caught up with at the next start', async () => {
  await withSaved(async ({ mai, start }) => {
    const first = start();
    first.app.db.query('DELETE FROM record_versions WHERE record_id = ?').run(mai);
    first.app.db.query('DELETE FROM records WHERE id = ?').run(mai);
    expect(receipts(first)).toBe(1);
    first.app.close();
    const next = start();
    try { expect(receipts(next)).toBe(0); } finally { next.app.close(); }
  });
}, 30_000);

test('a backup and what is restored from it keep the way back', async () => {
  await withSaved(async ({ mai, id, home, start }) => {
    const backup = backUpDatabase(home)!;
    const before = start();
    await before.call('POST', `/api/chat-changes/saved/${id}/undo`);
    before.app.close();
    expect(backup.startsWith(join(backupsPath(home)))).toBe(true);
    restoreUpgradeDatabase(home, backup);
    const after = start();
    try {
      expect(await after.saved()).toEqual([id]);
      await after.call('POST', `/api/chat-changes/saved/${id}/undo`);
      expect(after.app.db.query("SELECT json_extract(data, '$.phone') AS phone FROM records WHERE id = ?").get(mai)).toEqual({ phone: null });
    } finally { after.app.close(); }
  });
}, 30_000);

test('the clean-up page is told how many saved changes can no longer be taken back, and only for old versions', async () => {
  await withSaved(async ({ id, start }) => {
    const lumen = start();
    try {
      lumen.app.db.query('UPDATE record_versions SET ts = ts - 40 * 86400000').run();
      const preview = (category: string, keep: number) => lumen.call<RetentionPreview>('POST', '/api/retention/preview', { category, keep });
      expect((await preview('versions', 90)).undo).toBeUndefined();
      expect((await preview('chat', 30)).undo).toBeUndefined();
      const plan = await preview('versions', 30);
      expect(plan.undo).toBe(1);
      await lumen.call('POST', `/api/retention/${plan.token}/confirm`, { confirm: true });
      expect(await lumen.refused('POST', `/api/chat-changes/saved/${id}/undo`)).toBe('plan_history_gone');
    } finally { lumen.app.close(); }
  });
}, 30_000);

test('a new entry that got a fact since stays over both addresses, and what was added is read as it was written', async () => {
  for (const where of ['chat', 'saved'] as const) {
    const at = planChat();
    try {
      const [mai, chat] = [at.contact('Mai Tran'), at.chat()];
      await at.talk(chat, 'Set her phone to 555 0100 and add a task: call Mai', [request, planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }, { do: 'add', record: 'a', field: 'Tasks', value: 'call Mai' }])], { used: [mai] });
      const plan = at.act(at.plan(chat)!, 'apply');
      const [call] = at.store.links.titlesInOrder('default-tasks');
      at.facts.add(call!.id, { label: 'Say', value: '"Bearer" of news, token: 5' });
      at.store.db.query('VACUUM INTO ?').run(databasePath(at.temp.home));
      const lumen = running(at.temp.home);
      try {
        const path = where === 'chat' ? `/api/chat-changes/threads/${chat}/plans/${plan.id}/undo` : `/api/chat-changes/saved/${plan.id}/undo`;
        const body = where === 'chat' ? { updatedAt: plan.updatedAt } : {};
        expect(await lumen.refused('POST', path, body)).toBe('chat_change_added');
        await lumen.call('POST', path, { ...body, keep: { [call!.id]: [] } });
        const { plans } = await lumen.call<{ plans: unknown[] }>('GET', `/api/chat-changes/threads/${chat}`);
        expect(plans).toMatchObject([{ status: 'undone', kept: [{ id: call!.id, title: 'call Mai' }] }]);
        expect(lumen.app.db.query("SELECT json_extract(data, '$.phone') AS phone FROM records WHERE id = ?").get(mai)).toEqual({ phone: null });
        // What was found is said to the person and written down nowhere.
        expect(JSON.stringify(lumen.app.db.query('SELECT * FROM meta').all())).not.toContain('of news');
        expect(JSON.stringify(await lumen.call('GET', '/api/audit'))).not.toContain('of news');
      } finally { lumen.app.close(); }
    } finally { at.close(); }
  }
}, 60_000);
