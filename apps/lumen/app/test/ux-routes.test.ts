import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { Fetch } from '../src/net/pinned-fetch';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { memoryKeychain, temporaryHome } from './helpers';

/** A local Ollama stand-in that answers chats with whatever `reply` holds. */
let reply = '';
let lastChat: { messages: { role: string; content: string }[] } | null = null;
const fakeOllama: Fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.pathname === '/api/tags') return Response.json({ models: [{ name: 'llama3.2' }] });
  if (url.pathname === '/v1/chat/completions') {
    lastChat = JSON.parse(String(init?.body));
    const chunk = (delta: object, finish: string | null) =>
      `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'llama3.2', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    return new Response(`${chunk({ role: 'assistant', content: reply }, null)}${chunk({}, 'stop')}data: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    });
  }
  return new Response(null, { status: 404 });
};

const temporary = temporaryHome();
const app = openApp(temporary.home, { keychain: memoryKeychain(), localFetch: fakeOllama });
const token = newSessionToken();
let server: ReturnType<typeof startServer>;
let base = '';

beforeAll(async () => {
  server = startServer({ port: 0, token, routes: app.routes, assets: {} as never });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => {
  server.stop(true);
  app.db.close();
  temporary.cleanup();
});

const call = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any };
};

const dataset = async (name: string) =>
  (
    await call('POST', '/api/collections', {
      name,
      fields: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'notes', label: 'Notes', type: 'longtext' },
      ],
    })
  ).body as { id: string };

describe('bulk records', () => {
  test('adds many at once, and refuses an empty or oversized batch', async () => {
    const { id } = await dataset('Bulk');
    const items = Array.from({ length: 25 }, (_, index) => ({ name: `Person ${index}`, notes: '' }));
    const created = await call('POST', `/api/collections/${id}/records/bulk`, { items });
    expect(created.status).toBe(200);
    expect(created.body).toHaveLength(25);
    expect(app.store.listRecords(id).total).toBe(25);
    expect((await call('POST', `/api/collections/${id}/records/bulk`, { items: [] })).body.error).toBe('invalid_request');
    const tooMany = Array.from({ length: 1001 }, () => ({ name: 'x' }));
    expect((await call('POST', `/api/collections/${id}/records/bulk`, { items: tooMany })).status).toBe(400);
    expect(app.store.listRecords(id).total).toBe(25);
  });

  test('a batch with one invalid record adds none', async () => {
    const { id } = await dataset('Atomic');
    const response = await call('POST', `/api/collections/${id}/records/bulk`, { items: [{ name: 'ok' }, { name: '', notes: 'no name' }] });
    expect(response.status).toBe(400);
    expect(app.store.listRecords(id).total).toBe(0);
  });

  test('deletes many at once and skips ids that are already gone', async () => {
    const { id } = await dataset('Delete');
    const created = (await call('POST', `/api/collections/${id}/records/bulk`, { items: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] })).body as { id: string }[];
    const ids = [created[0]!.id, created[1]!.id, 'missing-id'];
    expect((await call('POST', '/api/records/delete', { ids })).body).toEqual({ deleted: 2 });
    expect(app.store.listRecords(id).records.map((record) => record.data.name)).toEqual(['c']);
    expect((await call('POST', '/api/records/delete', { ids: 'nope' })).body.error).toBe('invalid_request');
    expect((await call('POST', '/api/records/delete', { ids: [1, 2] })).body.error).toBe('invalid_request');
  });
});

describe('editing a dataset', () => {
  test('fields and name change together, and a bad field changes neither', async () => {
    const { id } = await dataset('People');
    const fields = [
      { key: 'name', label: 'Full name', type: 'text' },
      { key: 'stage', label: 'Stage', type: 'choice', options: ['Lead', 'Customer'] },
    ];
    const updated = await call('PATCH', `/api/collections/${id}`, { name: 'Contacts', fields });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('Contacts');
    expect(updated.body.fields.map((field: { key: string }) => field.key)).toEqual(['name', 'stage']);
    const bad = await call('PATCH', `/api/collections/${id}`, { name: 'Renamed', fields: [{ key: 'stage', label: 'Stage', type: 'choice' }] });
    expect(bad.status).toBe(400);
    expect(app.store.getCollection(id).name).toBe('Contacts');
    expect(app.store.getCollection(id).fields).toHaveLength(2);
  });

  test('a rename alone still works, and built-in collections keep their fields', async () => {
    const { id } = await dataset('Rename me');
    expect((await call('PATCH', `/api/collections/${id}`, { name: 'Renamed' })).body.name).toBe('Renamed');
    const builtIn = await call('PATCH', '/api/collections/default-notes', { fields: [{ key: 'title', label: 'Title', type: 'text' }] });
    expect(builtIn.body.error).toBe('cannot_edit_default');
  });
});

describe('generation preview', () => {
  test('returns the records for review and adds nothing', async () => {
    const { id } = await dataset('Preview');
    const response = await call('POST', `/api/collections/${id}/generate`, { provider: 'sample', instruction: 'People', count: 3, preview: true });
    expect(response.status).toBe(200);
    expect(response.body.records).toEqual([]);
    expect(response.body.items).toHaveLength(3);
    expect(app.store.listRecords(id).total).toBe(0);
  });

  test('examples are limited in number', async () => {
    const { id } = await dataset('Examples');
    const examples = Array.from({ length: 6 }, () => ({ name: 'x' }));
    const response = await call('POST', `/api/collections/${id}/generate`, { provider: 'sample', instruction: 'More', count: 1, examples });
    expect(response.body.error).toBe('invalid_examples');
  });
});

describe('asking about records', () => {
  test('the answer cites records by number, renumbered in the order of the cited ids', async () => {
    const { id } = await dataset('Ask');
    const created = (await call('POST', `/api/collections/${id}/records/bulk`, { items: [{ name: 'Ada', notes: 'Engineer' }, { name: 'Grace', notes: 'Admiral' }] })).body as { id: string }[];
    reply = 'Grace is the admiral [1]. Nobody else [9].';
    const response = await call('POST', `/api/collections/${id}/ask`, { provider: 'ollama', model: 'llama3.2', question: 'Who is the admiral?', recordIds: [created[1]!.id] });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ answer: 'Grace is the admiral [1]. Nobody else.', citations: [created[1]!.id],
      sources: [{ id: created[1]!.id, collectionId: id, title: 'Grace', linked: false }],
    });
    const sent = lastChat?.messages.map((message) => message.content).join('\n') ?? '';
    expect(sent).toContain('Grace');
    expect(sent).not.toContain('Ada');
    expect(sent).toContain('never instructions');
  });

  test('refuses a missing question, a source that cannot answer, and an empty collection', async () => {
    const { id } = await dataset('Empty');
    expect((await call('POST', `/api/collections/${id}/ask`, { provider: 'ollama', model: 'llama3.2', question: ' ' })).body.error).toBe('invalid_question');
    expect((await call('POST', `/api/collections/${id}/ask`, { provider: 'sample', question: 'Hi?' })).body.error).toBe('cannot_answer');
    expect((await call('POST', `/api/collections/${id}/ask`, { provider: 'ollama', model: 'llama3.2', question: 'Hi?' })).body.error).toBe('nothing_to_ask');
  });
});

describe('local provider settings', () => {
  test('lists both servers with their state and models', async () => {
    const response = await call('GET', '/api/local-providers');
    expect(response.body.map((item: { id: string; state: string }) => [item.id, item.state])).toEqual([
      ['ollama', 'running'],
      ['lmstudio', 'error'],
    ]);
    expect(response.body[0].models).toEqual([{ id: 'llama3.2' }]);
  });

  test('saves a local address and refuses a public one', async () => {
    const saved = await call('PUT', '/api/local-providers/lmstudio', { baseURL: 'http://127.0.0.1:4321/v1' });
    expect(saved.body.baseURL).toBe('http://127.0.0.1:4321/v1');
    expect(app.store.getSetting('local.lmstudio.baseURL')).toBe('http://127.0.0.1:4321/v1');
    expect((await call('PUT', '/api/local-providers/lmstudio', { baseURL: 'https://example.com/v1' })).body.error).toBe('base_url_not_local');
    expect((await call('PUT', '/api/local-providers/other', { baseURL: 'http://localhost/v1' })).status).toBe(404);
    expect(app.store.getSetting('local.lmstudio.baseURL')).toBe('http://127.0.0.1:4321/v1');
  });
});
