import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from '../db/store';
import { RECORD_ID } from '../domain/fields';
import { LumenError } from '../errors';
import { checkHidden } from '../secrets/hidden';
import { redactStoredText } from '../secrets/redact';
import { drafts } from '../chat/drafts';
import { BUILTIN_KEYS, builtinFor, builtinId, builtinVersion } from './builtin';
import { builtinChoices, builtinOff, chooseBuiltin, chosenBuiltin, turnBuiltin } from './chosen';
import { ownVersions, preview, selectedVersions } from './context';
import { inspect } from './tools';
import { type ChatChoices, type Choice, type Entry, type Library, STUDIO_LIMITS, type StudioSource, TOOLS } from './types';

const revision = z.string().regex(/^[a-f0-9]{32}$/);
/** How long a deleted entry can be put back. It is held in memory only, never in a second table. */
const UNDO_MS = 5 * 60_000;
const COLUMNS = 'id, kind, title, body, origin, edited_by AS editedBy, created_at AS createdAt, updated_at AS updatedAt';
const fresh = () => randomBytes(16).toString('hex');
const entry = z.strictObject({
  revision,
  kind: z.enum(['memory', 'skill']),
  title: z.string().trim().min(1).max(STUDIO_LIMITS.title),
  body: z.string().trim().min(1).max(STUDIO_LIMITS.skill),
});
const selection = z.strictObject({
  revision,
  chatRevision: z.union([revision, z.literal('')]),
  ids: z.array(z.uuid()).max(STUDIO_LIMITS.recall + 1),
  /** The language of a built-in skill, when the question does not say. */
  locale: z.enum(['en', 'vi']).default('en'),
});
const control = z.strictObject({ revision, tool: z.enum(TOOLS), enabled: z.boolean() });
const builtin = z.strictObject({ revision, skill: z.enum(BUILTIN_KEYS), enabled: z.boolean() });
const run = z.strictObject({ revision, collectionId: z.string().regex(RECORD_ID), tool: z.enum(TOOLS) });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new LumenError('invalid_request');
  return result.data;
}

function clean(text: string, max: number) {
  const safe = redactStoredText(text.replace(/[\p{Cc}\p{Cf}]/gu, (c) => c === '\n' ? c : ' ').trim());
  if (!safe || safe.length > max) throw new LumenError('invalid_request');
  return safe;
}

export class Studio {
  private readonly removed = new Map<string, Entry>();

  constructor(private readonly store: Store, private readonly now: () => number = Date.now) {}

  private state(expected?: string): Pick<Library, 'revision' | 'enabled'> {
    const row = this.store.db.query('SELECT * FROM studio_controls WHERE singleton = 1').get() as {
      revision: string; duplicates: number; completeness: number;
    };
    if (expected !== undefined && expected !== row.revision) throw new LumenError('studio_stale', 409);
    return {
      revision: row.revision,
      enabled: { duplicates: row.duplicates === 1, completeness: row.completeness === 1 },
    };
  }

  library(): Library {
    return this.store.db.transaction(() => ({
      ...this.state(),
      entries: this.store.db.query(`
        SELECT ${COLUMNS} FROM studio_entries ORDER BY updated_at DESC, id LIMIT ?`).all(STUDIO_LIMITS.entries * 2) as Entry[],
      builtinOff: builtinOff(this.store),
    }))();
  }

  private change(expected: string | undefined, apply: () => void) {
    return this.store.db.transaction(() => {
      this.state(expected);
      apply();
      this.store.db.query('UPDATE studio_controls SET revision = ?').run(fresh());
      return this.library();
    }).immediate();
  }

  save(value: unknown, id?: string, source: StudioSource = 'user') {
    const data = parse(entry, value);
    const title = clean(data.title.replace(/\s+/gu, ' '), STUDIO_LIMITS.title);
    const body = clean(data.body, STUDIO_LIMITS[data.kind]);
    const db = this.store.db;
    return this.change(data.revision, () => {
      // What a program writes is compared with what is stored.
      if (source !== 'user') checkHidden({ title: data.title, body: data.body }, (id && db.query('SELECT title, body FROM studio_entries WHERE id = ?').get(id) as { title: string; body: string } | null) || {});
      const time = this.now();
      if (id !== undefined) {
        const edit = db.query(`UPDATE studio_entries SET title = ?, body = ?, edited_by = ?, updated_at = max(updated_at + 1, ?)
          WHERE id = ? AND kind = ?`).run(title, body, source, time, parse(z.uuid(), id), data.kind);
        if (!edit.changes) throw new LumenError('studio_stale', 409);
        return;
      }
      this.room(data.kind);
      db.query(`INSERT INTO studio_entries(id, kind, title, body, origin, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), data.kind, title, body, source, time, time);
    });
  }

  private room(kind: Entry['kind']) {
    const count = this.store.db.query('SELECT count(*) AS n FROM studio_entries WHERE kind = ?').get(kind) as { n: number };
    if (count.n >= STUDIO_LIMITS.entries) throw new LumenError('studio_full', 409);
  }

  remove(id: string, expected: unknown) {
    const entryId = parse(z.uuid(), id);
    return this.change(parse(revision, expected), () => {
      const gone = this.store.db.query(`DELETE FROM studio_entries WHERE id = ? RETURNING ${COLUMNS}`).get(entryId) as Entry | null;
      if (!gone) throw new LumenError('studio_stale', 409);
      this.removed.set(entryId, gone);
      setTimeout(() => this.removed.delete(entryId), UNDO_MS).unref();
    });
  }

  /** Undo of a memory that was just saved. One that was edited since stays. */
  undoNew(id: string) {
    const entryId = parse(z.uuid(), id);
    return this.change(undefined, () => {
      const found = this.store.db.query('SELECT created_at = updated_at AS same FROM studio_entries WHERE id = ?').get(entryId) as { same: number } | null;
      if (found && !found.same) throw new LumenError('memory_changed', 409);
      this.store.db.query('DELETE FROM studio_entries WHERE id = ?').run(entryId);
    });
  }

  /** Puts a deleted entry back as it was. Chats that used it have to choose it again, as after an edit. */
  restore(id: string) {
    const item = this.removed.get(parse(z.uuid(), id));
    if (!item) throw new LumenError('not_found', 404);
    const library = this.change(undefined, () => {
      this.room(item.kind);
      this.store.db.query(`INSERT INTO studio_entries(id, kind, title, body, origin, edited_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(item.id, item.kind, item.title, item.body, item.origin, item.editedBy, item.createdAt, item.updatedAt);
    });
    this.removed.delete(item.id);
    return library;
  }

  status(threadId: string) {
    if (drafts(this.store).has(threadId)) return { count: selectedVersions(this.store, threadId).length };
    const row = this.store.db.query(`SELECT count(s.entry_id) AS count FROM chat_threads t
      LEFT JOIN studio_selections s ON s.thread_id = t.id WHERE t.id = ? GROUP BY t.id`)
      .get(parse(z.uuid(), threadId)) as { count: number } | null;
    if (!row) throw new LumenError('not_found', 404);
    return { count: row.count + Number(chosenBuiltin(this.store, threadId) !== undefined) };
  }

  choices(threadId: string): ChatChoices {
    const db = this.store.db;
    return db.transaction(() => {
      const draft = drafts(this.store).get(threadId);
      const thread = draft ?? db.query(`SELECT c.revision FROM chat_threads t LEFT JOIN studio_chats c ON c.thread_id = t.id
        WHERE t.id = ?`).get(parse(z.uuid(), threadId)) as { revision: string | null } | null;
      if (!thread) throw new LumenError('not_found', 404);
      const selected = draft ? ownVersions(this.store, threadId).map(({ id }) => ({ entry_id: id }))
        : db.query('SELECT entry_id FROM studio_selections WHERE thread_id = ?').all(threadId) as { entry_id: string }[];
      const { revision, entries } = this.library();
      const chosen = chosenBuiltin(this.store, threadId)?.skill;
      const builtins = builtinChoices(this.store).map((choice): Choice => ({
        id: builtinId(choice), title: choice, kind: 'skill', updatedAt: builtinVersion(choice), preview: '', builtin: choice, selected: choice === chosen,
      }));
      return {
        revision, chatRevision: thread.revision ?? '',
        entries: entries.map(({ id, title, kind, body, updatedAt }) => ({
          id, title, kind, updatedAt, preview: preview({ kind, body }), selected: selected.some((row) => row.entry_id === id),
        }) as Choice).concat(builtins),
      };
    })();
  }

  select(threadId: string, value: unknown) {
    const data = parse(selection, value);
    const db = this.store.db;
    return db.transaction(() => {
      const current = this.choices(threadId);
      if (current.revision !== data.revision || current.chatRevision !== data.chatRevision) {
        throw new LumenError('studio_stale', 409);
      }
      const picked = current.entries.filter((item) => data.ids.includes(item.id));
      const skills = picked.filter((item) => item.kind === 'skill').length;
      if (picked.length !== data.ids.length || skills > 1 || picked.length - skills > STUDIO_LIMITS.recall) {
        throw new LumenError('invalid_request');
      }
      const own = picked.filter((item) => !item.builtin);
      const skill = picked.map((item) => builtinFor(item.id)).find(Boolean);
      const draft = drafts(this.store).get(threadId);
      if (draft) {
        draft.revision = fresh();
        draft.selected = own.map(({ id, updatedAt }) => ({ id, updatedAt }));
        chooseBuiltin(this.store, threadId, skill, data.locale, draft.revision);
        return this.choices(threadId);
      }
      const next = fresh();
      db.query(`INSERT INTO studio_chats(thread_id, revision) VALUES (?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET revision = excluded.revision`).run(threadId, next);
      db.query('DELETE FROM studio_selections WHERE thread_id = ?').run(threadId);
      const insert = db.query('INSERT INTO studio_selections(thread_id, entry_id) VALUES (?, ?)');
      for (const { id } of own) insert.run(threadId, id);
      chooseBuiltin(this.store, threadId, skill, data.locale, next);
      return this.choices(threadId);
    }).immediate();
  }

  configure(value: unknown) {
    const data = parse(control, value);
    return this.change(data.revision, () => {
      const enabled = this.state().enabled;
      enabled[data.tool] = data.enabled;
      this.store.db.query('UPDATE studio_controls SET duplicates = ?, completeness = ?')
        .run(Number(enabled.duplicates), Number(enabled.completeness));
    });
  }

  /** Turns a built-in skill on or off in this project. */
  configureBuiltin(value: unknown) {
    const data = parse(builtin, value);
    return this.change(data.revision, () => turnBuiltin(this.store, data.skill, data.enabled));
  }

  scan(value: unknown) {
    const data = parse(run, value);
    return this.store.db.transaction(() => {
      if (!this.state(data.revision).enabled[data.tool]) throw new LumenError('studio_disabled', 409);
      return inspect(this.store, data);
    })();
  }
}
