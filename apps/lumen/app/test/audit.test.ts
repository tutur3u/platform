import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { AuditEvent } from '../src/audit/store';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0).reverse()) clean(); });

function open() {
  const data = temporaryHome();
  const app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', desktop: () => 'missing' });
  cleanups.push(data.cleanup, () => app.close());
  const request = <T>(method: string, path: string, body?: object) => dispatch(app.routes, new Request('http://localhost/api/' + path, {
    method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })) as Promise<T>;
  return { app, request, find: async (q: string) => (await request<{ events: AuditEvent[] }>('GET', `audit?${new URLSearchParams({ q })}`)).events.map((event) => `${event.action} ${event.outcome}`) };
}

test('looking something up is not recorded, and the change next to it still is', async () => {
  const { request, find } = open();
  expect(await request<object>('POST', 'desktop/status')).toMatchObject({ state: 'missing' });
  await request('POST', 'retention/preview', { category: 'logs', keep: 30 });
  const { content } = await request<{ content: string }>('GET', 'data/export');
  expect(await request<object>('POST', 'data/import/preview', { content })).toHaveProperty('collections');
  await request('POST', 'desktop/install');
  expect(await find('')).toEqual(['POST /api/desktop/install accepted', 'GET /api/data/export accepted']);
});

test('what a model would be sent for a profile is a look, and filling it is recorded', async () => {
  const { app, request, find } = open();
  app.store.setSetting('default.ask.provider', 'ollama');
  app.store.setSetting('default.ask.model', 'pretend:8b');
  const { id } = await request<{ id: string }>('POST', 'profile/organizations', { name: 'Kite Trust' });
  for (const path of ['profile/fill', `profile/organizations/${id}/fill`]) {
    expect(await request<object>('POST', `${path}/plan`, { fields: ['goals'], locale: 'en' })).toMatchObject({ model: { model: 'pretend:8b' } });
    await request('POST', `${path}/accept`, { items: [{ field: 'goals', text: 'Learn to sail', before: '' }] });
  }
  expect(await find('')).toEqual(['POST /api/profile/organizations/:id/fill/accept accepted', 'POST /api/profile/fill/accept accepted', 'POST /api/profile/organizations accepted']);
});

test('the search finds the words on the page in both languages, and still the stored addresses', async () => {
  const { app, request, find } = open();
  const add = (action: string, outcome = 'accepted', actor: 'user' | 'model' = 'user', entity?: string) => app.audit.append({ actor, action, outcome, entity });
  add('POST /api/backups');
  add('DELETE /api/records/:id', 'record_missing');
  add('POST /api/records/delete');
  add('mcp.lumen_records', 'accepted', 'model');
  add('PATCH /api/preferences', 'accepted', 'user', 'lumen.theme');
  add('POST /api/read-again/undo', 'restore_hidden');
  const backup = ['POST /api/backups accepted'];
  for (const q of ['Made a backup', 'BACKUP', 'Tạo bản sao lưu', 'sao luu', '/api/backups']) expect([q, await find(q)]).toEqual([q, backup]);
  const deleted = ['POST /api/records/delete accepted', 'DELETE /api/records/:id record_missing'];
  for (const q of ['Deleted records', 'Xóa bản ghi', 'xoa ban ghi']) expect([q, await find(q)]).toEqual([q, deleted]);
  for (const q of ['Attempted: Deleted', 'Đã thử: Xóa', 'record_missing']) expect([q, await find(q)]).toEqual([q, [deleted[1]!]]);
  for (const q of ['Model', 'mô hình', 'lumen_records']) expect([q, await find(q)]).toEqual([q, ['mcp.lumen_records accepted']]);
  for (const q of ['Changed a preference', 'tùy chọn', 'lumen.theme']) expect([q, await find(q)]).toEqual([q, ['PATCH /api/preferences accepted']]);
  expect(await find('đã chấp nhận')).toHaveLength(4);
  expect(await find('no such words')).toEqual([]);
  for (const q of ['Asked first', 'Đã hỏi lại trước', 'da hoi lai', 'restore_hidden']) expect([q, await find(q)]).toEqual([q, ['POST /api/read-again/undo restore_hidden']]);
  expect(await find('  ')).toHaveLength(6);
  const { events } = await request<{ events: AuditEvent[] }>('GET', `audit?${new URLSearchParams({ q: 'Xóa bản ghi', actor: 'model' })}`);
  expect(events).toEqual([]);
});
