import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { openProject } from '../src/app';
import { MIGRATIONS, openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { bindProject, parseAccess } from '../src/mcp/project';
import { toolset } from '../src/mcp/tools';
import { databasePath } from '../src/paths';
import { dispatch } from '../src/server/router';
import { studioRoutes } from '../src/server/studio-routes';
import { STUDIO_MIGRATION } from '../src/studio/migration';
import { Studio } from '../src/studio/service';
import type { Entry, Library } from '../src/studio/types';
import { attribution } from '../src/ui/components/studio/attribution';
import { enStudio } from '../src/ui/i18n/en-studio';
import { viStudio } from '../src/ui/i18n/vi-studio';
import { memoryKeychain, temporaryHome } from './helpers';

for (const kind of ['memory', 'skill'] as const) {
  test(`${kind} creation and last edit reflect the server channel across MCP and UI writes`, async () => {
    const temp = temporaryHome();
    const options = { keychain: memoryKeychain(), logsPath: ':memory:', fetch: async () => { throw new Error('No live calls'); } };
    const app = openProject(temp.home, options);
    try {
      const studio = new Studio(app.store);
      const routes = studioRoutes(app.store);
      const access = parseAccess(['--allow-write']);
      const tools = toolset(access, bindProject(temp.home, access, (action) => action(), options));
      const mcp = async (name: string, input: object) => {
        const reply = await tools.find('lumen_studio' + name)!(input, new AbortController().signal);
        return JSON.parse(reply.content[0]!.text) as { revision: string; entry: Entry; entries: Partial<Entry>[] };
      };
      const ui = async (body: object, id?: string) => await dispatch(routes, new Request(
        'http://localhost/api/studio/entries' + (id ? '/' + id : ''), {
          method: id ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        },
      )) as Library;

      const input = { kind, title: 'Sample', body: 'Initial text', revision: studio.library().revision };
      await expect(mcp('_create', { ...input, origin: 'user' })).rejects.toThrow('invalid_arguments');
      await expect(ui({ ...input, origin: 'mcp' })).rejects.toThrow('invalid_request');
      const created = await mcp('_create', input);
      const entryId = created.entry.id;
      expect(created.entry).toMatchObject({ kind, origin: 'mcp', editedBy: null });
      for (const messages of [enStudio, viStudio]) {
        const labels = attribution(created.entry).map(({ key }) => messages[key]);
        expect(labels).toHaveLength(1);
        expect(labels[0]).toContain('MCP');
        expect(labels[0]).not.toBe(messages['studio.origin.user']);
      }
      expect(studio.library().entries).toEqual([created.entry]);
      const edit = { ...input, body: 'UI edit', revision: created.revision };
      await expect(ui({ ...edit, editedBy: 'mcp' }, entryId)).rejects.toThrow('invalid_request');
      const edited = await ui(edit, entryId);
      expect(edited.entries[0]).toMatchObject({ origin: 'mcp', editedBy: 'user', createdAt: created.entry.createdAt });
      expect(attribution(edited.entries[0]!).map(({ key }) => key)).toEqual(['studio.origin.mcp', 'studio.edited.user']);
      expect((await mcp('_entry', { entryId })).entry).toEqual(edited.entries[0]!);

      const local = await ui({ ...input, revision: edited.revision });
      const localEntry = local.entries.find((item) => item.id !== entryId)!;
      expect(localEntry).toMatchObject({ origin: 'user', editedBy: null });
      const update = { ...input, entryId: localEntry.id, body: 'MCP edit', revision: local.revision };
      await expect(mcp('_update', { ...update, editedBy: 'user' })).rejects.toThrow('invalid_arguments');
      const result = await mcp('_update', update);
      expect(result.entry).toMatchObject({ origin: 'user', editedBy: 'mcp', createdAt: localEntry.createdAt });
      expect(attribution(result.entry).map(({ key }) => key)).toEqual(['studio.origin.user', 'studio.edited.mcp']);
      expect(result.entry.updatedAt).toBeGreaterThan(localEntry.updatedAt);
      const listed = (await mcp('', {})).entries.find((item) => item.id === localEntry.id)!;
      expect(listed).toMatchObject({ origin: 'user', editedBy: 'mcp' });
      expect(listed.body).toBeUndefined();
    } finally {
      app.close();
      temp.cleanup();
    }
  });
}

test('the Studio upgrade preserves selections and text without guessing who wrote existing entries', () => {
  const temp = temporaryHome();
  const path = databasePath(temp.home);
  const id = crypto.randomUUID();
  const thread = crypto.randomUUID();
  try {
    const old = new Database(path);
    try {
      const version = MIGRATIONS.indexOf(STUDIO_MIGRATION) + 1;
      for (const sql of MIGRATIONS.slice(0, version)) old.exec(sql);
      old.exec(`PRAGMA user_version = ${version}`);
      old.run(`INSERT INTO chat_threads(id, scope, created_at, updated_at) VALUES (?, '{"kind":"all"}', 1, 1)`, [thread]);
      old.run("INSERT INTO studio_entries(id, kind, title, body, created_at, updated_at) VALUES (?, 'skill', 'Title', 'Text', 1, 2)", [id]);
      old.run("INSERT INTO studio_chats(thread_id, revision) VALUES (?, 'abc')", [thread]);
      old.run('INSERT INTO studio_selections(thread_id, entry_id) VALUES (?, ?)', [thread, id]);
    } finally {
      old.close();
    }
    const db = openDatabase(path);
    try {
      const studio = new Studio(new Store(db));
      const current = studio.library();
      expect(current.entries).toEqual([{
        id, kind: 'skill', title: 'Title', body: 'Text', createdAt: 1, updatedAt: 2, origin: 'unknown', editedBy: null,
      }]);
      expect(attribution(current.entries[0]!).map(({ key }) => key)).toEqual(['studio.origin.unknown', 'studio.edited.unknown']);
      expect(studio.status(thread).count).toBe(1);
      expect(db.query('PRAGMA foreign_key_check').all()).toEqual([]);
      const edited = studio.save({ revision: current.revision, kind: 'skill', title: 'Title', body: 'Edited' }, id, 'mcp');
      expect(edited.entries[0]).toMatchObject({ origin: 'unknown', editedBy: 'mcp' });
      expect(studio.status(thread).count).toBe(0);
    } finally {
      db.close();
    }
  } finally {
    temp.cleanup();
  }
});
