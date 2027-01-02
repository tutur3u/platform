import { afterEach, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { trackActivity } from '../src/chat/activity';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { dispatch } from '../src/server/router';
import { studioRoutes } from '../src/server/studio-routes';
import { selectedVersions, studioContext } from '../src/studio/context';
import { Studio } from '../src/studio/service';
import { compact, type Library, STUDIO_LIMITS } from '../src/studio/types';
import { canaryKey, temporaryHome } from './helpers';

let store: Store;
let studio: Studio;
let threadId: string;
const addThread = (target: Store, id: string = crypto.randomUUID()) => {
  target.db.query(`INSERT INTO chat_threads(id, scope, created_at, updated_at) VALUES (?, '{"kind":"all"}', 1, 1)`).run(id);
  return id;
};
const memory = { title: 'Format', body: 'Prefer short paragraphs', kind: 'memory' };
const skill = { title: 'Review', body: 'List the decisions first', kind: 'skill' };

beforeEach(() => {
  store = new Store(openDatabase(':memory:'));
  studio = new Studio(store);
  threadId = addThread(store);
});
afterEach(() => store.db.close());

function observed(id = threadId) {
  return { scope: { kind: 'all' as const }, studio: selectedVersions(store, id), latest: null };
}

function add(data = memory) {
  const result = studio.save({ ...data, revision: studio.library().revision });
  return result.entries.find((entry) => entry.title === data.title)!;
}

function select(ids: string[], target = threadId) {
  const { revision, chatRevision } = studio.choices(target);
  return studio.select(target, { revision, chatRevision, ids });
}

test('explicit choices survive reopening the project, with provenance and no shared chat scope', () => {
  const temp = temporaryHome();
  const path = join(temp.home, 'project.sqlite');
  let local = new Store(openDatabase(path));
  try {
    const id = addThread(local);
    const service = new Studio(local);
    const library = service.save({ ...memory, revision: service.library().revision });
    const saved = library.entries[0]!;
    service.select(id, { revision: library.revision, chatRevision: '', ids: [saved.id] });
    local.db.close();
    local = new Store(openDatabase(path));
    expect(new Studio(local).library().entries).toMatchObject([{ ...memory, origin: 'user', id: saved.id }]);
    expect(studioContext(local, id)).toContain(memory.body);
    expect(studioContext(local, addThread(local))).toBe('');
  } finally {
    local.db.close();
    temp.cleanup();
  }
});

test('research, plain answers and a different chat only receive their approved inputs', async () => {
  // Research plans only where something is saved to look into.
  store.createRecords('default-notes', [{ title: 'Saved' }]);
  const note = add({ ...memory, body: memory.body + ' important'.repeat(50) + ' hidden tail' });
  const instruction = add(skill);
  const calls: TextInput[] = [];
  const generation = new GenerationService(store, [{
    id: 'fixture', label: 'Fixture', defaultModel: 'local', ready: async () => true, generate: async () => [],
    prepareText: async () => async (request) => { calls.push(request); return 'Plain answer'; },
  }]);
  const question = { provider: 'fixture', threadId, question: 'What is next?' };
  await generation.ask({ ...question, observed: observed() });
  expect(calls[0]!.messages[0]!.content).not.toContain(memory.body);
  const choices = select([note.id, instruction.id]);
  const summary = choices.entries.find((item) => item.id === note.id)!.preview;
  expect(summary).toBe(compact(note.body));
  expect(summary.length).toBeLessThanOrEqual(STUDIO_LIMITS.summary);
  const trace = trackActivity('research', () => {});
  await generation.ask({ ...question, trace, observed: observed() });
  expect(calls).toHaveLength(3);
  expect(JSON.stringify(calls[1])).not.toContain(memory.body);
  expect(JSON.stringify(calls[1])).not.toContain(skill.body);
  expect(calls[2]!.messages[0]!.content).toContain(summary);
  expect(calls[2]!.messages[0]!.content).toContain(skill.body);
  expect(calls[2]!.messages[0]!.content).not.toContain('hidden tail');
  expect(calls[2]!.system).not.toContain(skill.body);
  expect(JSON.stringify(trace.activity)).not.toContain(memory.body);
  const other = addThread(store);
  await generation.ask({ ...question, threadId: other, observed: observed(other) });
  expect(JSON.stringify(calls[3])).not.toContain(skill.body);
  select([]);
  expect(studioContext(store, threadId)).toBe('');
  expect(studioContext(store)).toBe('');
});

test('live selection is checked after model preparation, including mid-request revocation', async () => {
  select([add().id]);
  const calls: TextInput[] = [];
  const generation = new GenerationService(store, [{
    id: 'fixture', label: 'Fixture', defaultModel: 'local', ready: async () => true, generate: async () => [],
    prepareText: async () => {
      select([]);
      return async (input) => { calls.push(input); return 'Plain answer'; };
    },
  }]);
  await generation.ask({ provider: 'fixture', threadId, observed: observed(), question: 'Review' });
  expect(calls).toHaveLength(1);
  expect(JSON.stringify(calls)).not.toContain(memory.body);
});

test('stale selections fail and changing scope, editing or deleting revokes recall', () => {
  const note = add();
  const other = addThread(store);
  const old = select([note.id]);
  select([note.id], other);
  store.db.query(`UPDATE chat_threads SET scope = '{"kind":"collections","ids":["default-notes"]}' WHERE id = ?`).run(threadId);
  expect(studioContext(store, threadId)).toBe('');
  expect(studioContext(store, other)).toContain(memory.body);
  expect(() => studio.select(threadId, { revision: old.revision, chatRevision: old.chatRevision, ids: [note.id] })).toThrow('studio_stale');
  const changed = studio.save({ ...memory, body: 'New words', revision: old.revision }, note.id);
  expect(studioContext(store, other)).toBe('');
  expect(changed.entries[0]!.createdAt).toBe(note.createdAt);
  expect(changed.entries[0]!.updatedAt).toBeGreaterThan(note.updatedAt);
  select([note.id]);
  expect(studioContext(store, threadId)).toContain('New words');
  expect(() => studio.remove(note.id, old.revision)).toThrow('studio_stale');
  studio.remove(note.id, changed.revision);
  expect(studio.status(threadId).count).toBe(0);
  expect(studioContext(store, threadId)).toBe('');
  expect(studio.library().entries).toEqual([]);
  expect(() => studio.save({ ...memory, revision: changed.revision }, note.id)).toThrow('studio_stale');
  expect(() => select([note.id])).toThrow('invalid_request');
});

test('separate databases with the same chat id cannot share entries or write revisions', () => {
  const second = new Store(openDatabase(':memory:'));
  try {
    addThread(second, threadId);
    const note = add();
    const choice = select([note.id]);
    const other = new Studio(second);
    expect(studioContext(second, threadId)).toBe('');
    expect(() => other.save({ ...memory, revision: choice.revision })).toThrow('studio_stale');
    expect(() => other.select(threadId, { revision: other.library().revision, chatRevision: '', ids: [note.id] })).toThrow('invalid_request');
    expect(other.library().entries).toEqual([]);
    store.db.query('DELETE FROM chat_threads WHERE id = ?').run(threadId);
    expect(store.db.query('SELECT * FROM studio_selections').all()).toEqual([]);
    expect(studio.library().entries).toHaveLength(1);
  } finally {
    second.db.close();
  }
});

test('reject duplicate, excessive, conflicting and stale selections without partial updates', () => {
  const a = add(skill);
  const b = add({ ...skill, title: 'Summarize' });
  const notes = Array.from({ length: STUDIO_LIMITS.recall + 1 }, (_, i) => add({ ...memory, title: String(i) }).id);
  const original = select([a.id]);
  expect(() => select([a.id, a.id])).toThrow('invalid_request');
  expect(() => select([a.id, b.id])).toThrow('invalid_request');
  expect(() => select(notes)).toThrow('invalid_request');
  expect(studio.choices(threadId)).toEqual(original);
  select([]);
  expect(() => studio.select(threadId, { revision: original.revision, chatRevision: original.chatRevision, ids: [b.id] })).toThrow('studio_stale');
  expect(studioContext(store, threadId)).toBe('');
});

test('routes require known input, redact key-shaped text and never accept activity as provenance', async () => {
  const routes = studioRoutes(store);
  const post = (body: object) => dispatch(routes, new Request('http://localhost/api/studio/entries', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  const revision = studio.library().revision;
  await expect(post({ ...memory, revision, reasoning: 'x' })).rejects.toThrow('invalid_request');
  await expect(post({ ...memory, revision, origin: 'chat' })).rejects.toThrow('invalid_request');
  await expect(post({ ...memory, revision, body: 'x'.repeat(1201) })).rejects.toThrow('invalid_request');
  await expect(post({ ...memory, revision, body: 'x'.repeat(20000) })).rejects.toThrow('request_too_large');
  const key = canaryKey();
  const result = await post({ ...memory, revision, body: key }) as Library;
  expect(result.entries[0]!.body).toBe('[redacted]');
  expect(JSON.stringify(studio.library())).not.toContain(key);
});
