import { afterAll, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { RelationshipStore } from '../src/db/relationships';
import { exportData, importData } from '../src/domain/data-transfer';
import type { LinkEntry, RecordTimeline, VersionEntry } from '../src/data/record-timeline-types';
import { LumenError } from '../src/errors';
import { ReviewService } from '../src/review/service';
import { dispatch } from '../src/server/router';
import type { StoredRecord } from '../src/ui/types';
import { memoryKeychain, temporaryHome } from './helpers';

const home = temporaryHome();
const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
afterAll(() => { app.close(); home.cleanup(); });

async function call(method: string, path: string, body?: unknown) {
  let response: unknown;
  try {
    response = await dispatch(app.routes, new Request(`http://localhost${path}`, {
      method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    }));
  } catch (error) {
    if (error instanceof LumenError) return { status: error.status, body: null as never };
    throw error;
  }
  if (!(response instanceof Response)) return { status: 200, body: response as never };
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as never };
}
const add = async (data: object) => (await call('POST', '/api/collections/default-notes/records', { data })).body as StoredRecord;
const edit = (id: string, data: object, updatedAt?: number) => call('PUT', `/api/records/${id}`, { data, updatedAt });
const timeline = async (id: string, before = '') => (await call('GET', `/api/records/${id}/timeline${before && `?before=${before}`}`)).body as RecordTimeline;
const versions = (value: RecordTimeline) => value.entries.filter((entry): entry is VersionEntry => entry.type === 'version');

describe('a record timeline', () => {
  test('says what changed, from what to what, and who did it, newest first', async () => {
    const { id } = await add({ title: 'Opening', body: 'March' });
    await edit(id, { title: 'Opening', body: 'April' });
    const [changed, created] = versions(await timeline(id));
    expect(changed).toMatchObject({ kind: 'changed', author: { who: 'user' }, changes: [{ key: 'body', before: 'March', after: 'April' }] });
    expect(created).toMatchObject({ kind: 'created', author: { who: 'user' }, restores: ['body'] });
    expect(changed!.restores).toBeNull();
  });

  test('a write nobody signed is unknown, not the person', async () => {
    const [record] = app.store.createRecords('default-notes', [{ title: 'Unsigned' }]);
    app.db.query('UPDATE record_versions SET fields = NULL, base_version = NULL WHERE record_id = ?').run(record!.id);
    expect(versions(await timeline(record!.id))[0]!.author).toBeNull();
  });

  test('restoring adds a version, can be undone, and refuses when the record moved on', async () => {
    const { id } = await add({ title: 'Lease', body: 'one year' });
    await edit(id, { title: 'Lease', body: 'two years' });
    const before = await timeline(id);
    const first = versions(before).at(-1)!;
    // The preview reads exactly the version that Restore would bring back.
    expect((await call('GET', `/api/records/${id}/history/version/${first.id}`)).body).toMatchObject({ data: { title: 'Lease', body: 'one year' } });
    expect((await call('GET', `/api/records/${id}/history/version/999999`)).status).toBe(404);
    const restored = (await call('POST', `/api/records/${id}/history/restore`, { id: first.id, expect: before.latest })).body as StoredRecord & { undo: { id: number; expect: number } };
    expect(restored.data.body).toBe('one year');
    const after = await timeline(id);
    expect(versions(after)).toHaveLength(3);
    expect(versions(after)[0]).toMatchObject({ kind: 'restored', restoredFrom: first.ts });
    expect((await call('POST', `/api/records/${id}/history/restore`, { id: first.id, expect: before.latest })).status).toBe(409);
    await call('POST', `/api/records/${id}/history/restore`, restored.undo);
    expect(((await call('GET', `/api/records/${id}`)).body as StoredRecord).data.body).toBe('two years');
    expect(versions(await timeline(id))).toHaveLength(4);
  });

  test('an editor that read an older version is told, and nothing is overwritten', async () => {
    const record = await add({ title: 'Budget', body: 'draft' });
    await Bun.sleep(2);
    expect((await edit(record.id, { title: 'Budget', body: 'mine' }, record.updatedAt)).status).toBe(200);
    expect((await edit(record.id, { title: 'Budget', body: 'too late' }, record.updatedAt)).status).toBe(409);
    expect(((await call('GET', `/api/records/${record.id}`)).body as StoredRecord).data.body).toBe('mine');
  });

  test('links added and removed show on both records', async () => {
    const [a, b] = [await add({ title: 'Garden' }), await add({ title: 'Seeds' })];
    const made = (await call('POST', '/api/relationships', { sourceId: a.id, targetId: b.id, label: 'needs' })).body as { relationship: { id: string } };
    const links = (value: RecordTimeline) => value.entries.filter((entry): entry is LinkEntry => entry.type === 'link');
    expect(links(await timeline(a.id))[0]).toMatchObject({ added: true, incoming: false, label: 'needs', author: { who: 'user' }, other: { title: 'Seeds' }, reason: null });
    expect(links(await timeline(b.id))[0]).toMatchObject({ added: true, incoming: true, other: { title: 'Garden' } });
    await call('DELETE', `/api/relationships/${made.relationship.id}`);
    expect(links(await timeline(a.id)).map((entry) => entry.added)).toEqual([false, true]);
  });

  describe('who made a link', () => {
    const relationships = new RelationshipStore(app.db, app.store.links);
    const newest = async (id: string) => (await timeline(id)).entries.find((entry): entry is LinkEntry => entry.type === 'link')!;
    const pair = async () => [await add({ title: `From ${crypto.randomUUID()}` }), await add({ title: `To ${crypto.randomUUID()}` })] as const;
    const learned = (status: string, subject: string) => {
      const [thread, turn, id] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
      app.db.query("INSERT INTO chat_threads VALUES (?, 'Plain', '{\"kind\":\"all\"}', 0, NULL, NULL, 1, 1)").run(thread);
      app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'Q', 'A', '[]', 'p', 'm', 1)").run(turn, thread);
      app.db.query("INSERT INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, created_at, updated_at) VALUES (?, ?, ?, 'fact', ?, ?, 'local', ?, 1, 1)")
        .run(id, thread, turn, id, JSON.stringify({ text: `Fact ${id}`, subjects: [subject], unresolved: [], explicit: true }), status);
      return id;
    };

    test('an app, Lumen and an import sign theirs, and an old link without a name stays without one', async () => {
      for (const [originRef, author] of [['mcp', { who: 'app' }], ['autopilot', { who: 'lumen' }], ['import', { who: 'import' }], [undefined, null], ['5e0c3a51-0000-4000-8000-000000000000', null]] as const) {
        const [a, b] = await pair();
        relationships.create({ sourceId: a.id, targetId: b.id, origin: originRef && originRef !== 'mcp' ? 'suggestion' : 'user', originRef });
        expect((await newest(a.id)).author).toEqual(author);
      }
    });

    test('links that came with an import say so', async () => {
      const [a, b] = await pair();
      relationships.create({ sourceId: a.id, targetId: b.id, label: 'kept' });
      const other = temporaryHome();
      const copy = openApp(other.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
      try {
        importData(copy.store, exportData(app.store).content);
        expect(copy.db.query("SELECT origin_ref FROM record_relationships WHERE label = 'kept'").get()).toEqual({ origin_ref: 'import' });
      } finally { copy.close(); other.cleanup(); }
    });

    test('a suggestion says who accepted it', async () => {
      for (const [by, author] of [['app', { who: 'user' }], ['mcp', { who: 'app' }]] as const) {
        const [a, b] = await pair();
        const key = crypto.randomUUID();
        app.db.query('INSERT INTO mind_ideas (id, source_id, target_id, label, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(key, a.id, b.id, 'about', 'Same garden', Date.now() + 1);
        const review = new ReviewService(app.store, relationships);
        const { undo } = review.change({ action: 'apply', keys: [key] }, undefined, by);
        expect(await newest(a.id)).toMatchObject({ author, via: 'suggestion', reason: 'Same garden' });
        expect(review.change(undo, undefined, by)).toEqual({ changed: 1 });
      }
    });

    test('a chat says whether the person accepted it or Lumen kept it, also after an undo', async () => {
      const subject = await add({ title: 'Subject' });
      const accepted = learned('proposed', subject.id);
      expect((await call('POST', `/api/learning/items/${accepted}/accept`, {})).status).toBe(200);
      expect(await newest(subject.id)).toMatchObject({ author: { who: 'user' }, via: 'chat' });
      await call('POST', `/api/learning/items/${accepted}/undo`, {});
      const made = async () => (await timeline(subject.id)).entries.filter((entry): entry is LinkEntry => entry.type === 'link' && entry.added);
      expect((await made())[0]).toMatchObject({ author: { who: 'user' }, via: 'chat' });
      const [a, b] = await pair();
      relationships.create({ sourceId: a.id, targetId: b.id, origin: 'learning', originRef: learned('auto', b.id) });
      expect(await newest(a.id)).toMatchObject({ author: { who: 'lumen' }, via: 'chat' });
    });

    test('a link that was brought back names who did it', async () => {
      const [a, b] = await pair();
      const body = { sourceId: a.id, targetId: b.id, label: 'needs' };
      const { relationship } = (await call('POST', '/api/relationships', body)).body as { relationship: { id: string } };
      await call('DELETE', `/api/relationships/${relationship.id}`);
      await Bun.sleep(2);
      await call('POST', '/api/relationships', body);
      expect(await newest(a.id)).toMatchObject({ added: true, author: { who: 'user' } });
    });

    test('a [[title]] that waited is linked by whoever wrote that record', async () => {
      const a = await add({ title: 'Waits', body: 'See [[Later page]]' });
      await add({ title: 'Later page' });
      expect(await newest(a.id)).toMatchObject({ added: true, author: { who: 'user' }, other: { title: 'Later page' } });
    });
  });

  test('older entries come in pages, each once', async () => {
    const { id } = await add({ title: 'Busy', body: '0' });
    for (let n = 1; n < 40; n++) await edit(id, { title: 'Busy', body: String(n) });
    const first = await timeline(id);
    const second = await timeline(id, first.next!);
    const ids = [...first.entries, ...second.entries].map((entry) => entry.id);
    expect(second.next).toBeNull();
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(40);
    expect(versions(second).at(-1)!.kind).toBe('created');
  });
});
