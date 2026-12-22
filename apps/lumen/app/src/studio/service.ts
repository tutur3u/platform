import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from '../db/store';
import { RECORD_ID } from '../domain/fields';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { drafts } from '../chat/drafts';
import { preview, selectedVersions } from './context';
import { acceptProposal, inspect } from './tools';
import { type ChatChoices, type Entry, type Library, STUDIO_LIMITS, type StudioSource, TOOLS } from './types';

const revision = z.string().regex(/^[a-f0-9]{32}$/);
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
});
const control = z.strictObject({ revision, tool: z.enum(TOOLS), enabled: z.boolean() });
const run = z.strictObject({ revision, collectionId: z.string().regex(RECORD_ID), tool: z.enum(TOOLS) });
const accept = run.extend({ tool: z.literal('dreaming'), id: z.string().regex(/^[a-f0-9]{64}$/), expires: z.number().int().positive() });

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
  constructor(private readonly store: Store, private readonly now: () => number = Date.now) {}

  private state(expected?: string): Pick<Library, 'revision' | 'enabled'> {
    const row = this.store.db.query('SELECT * FROM studio_controls WHERE singleton = 1').get() as {
      revision: string; duplicates: number; completeness: number; dreaming: number;
    };
    if (expected !== undefined && expected !== row.revision) throw new LumenError('studio_stale', 409);
    return {
      revision: row.revision,
      enabled: { duplicates: row.duplicates === 1, completeness: row.completeness === 1, dreaming: row.dreaming === 1 },
    };
  }

  library(): Library {
    return this.store.db.transaction(() => ({
      ...this.state(),
      entries: this.store.db.query(`
        SELECT id, kind, title, body, origin, edited_by AS editedBy, created_at AS createdAt, updated_at AS updatedAt
        FROM studio_entries ORDER BY updated_at DESC, id LIMIT ?`).all(STUDIO_LIMITS.entries * 2) as Entry[],
    }))();
  }

  private change(expected: string, apply: () => void) {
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
      const time = this.now();
      if (id !== undefined) {
        const edit = db.query(`UPDATE studio_entries SET title = ?, body = ?, edited_by = ?, updated_at = max(updated_at + 1, ?)
          WHERE id = ? AND kind = ?`).run(title, body, source, time, parse(z.uuid(), id), data.kind);
        if (!edit.changes) throw new LumenError('studio_stale', 409);
        return;
      }
      const count = db.query('SELECT count(*) AS n FROM studio_entries WHERE kind = ?').get(data.kind) as { n: number };
      if (count.n >= STUDIO_LIMITS.entries) throw new LumenError('studio_full', 409);
      db.query(`INSERT INTO studio_entries(id, kind, title, body, origin, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), data.kind, title, body, source, time, time);
    });
  }

  remove(id: string, expected: unknown) {
    return this.change(parse(revision, expected), () => {
      if (!this.store.db.query('DELETE FROM studio_entries WHERE id = ?').run(parse(z.uuid(), id)).changes) {
        throw new LumenError('studio_stale', 409);
      }
    });
  }

  status(threadId: string) {
    if (drafts(this.store).has(threadId)) return { count: selectedVersions(this.store, threadId).length };
    const row = this.store.db.query(`SELECT count(s.entry_id) AS count FROM chat_threads t
      LEFT JOIN studio_selections s ON s.thread_id = t.id WHERE t.id = ? GROUP BY t.id`)
      .get(parse(z.uuid(), threadId)) as { count: number } | null;
    if (!row) throw new LumenError('not_found', 404);
    return row;
  }

  choices(threadId: string): ChatChoices {
    const db = this.store.db;
    return db.transaction(() => {
      const draft = drafts(this.store).get(threadId);
      const thread = draft ?? db.query(`SELECT c.revision FROM chat_threads t LEFT JOIN studio_chats c ON c.thread_id = t.id
        WHERE t.id = ?`).get(parse(z.uuid(), threadId)) as { revision: string | null } | null;
      if (!thread) throw new LumenError('not_found', 404);
      const selected = draft ? selectedVersions(this.store, threadId).map(({ id }) => ({ entry_id: id }))
        : db.query('SELECT entry_id FROM studio_selections WHERE thread_id = ?').all(threadId) as { entry_id: string }[];
      const { revision, entries } = this.library();
      return {
        revision, chatRevision: thread.revision ?? '',
        entries: entries.map(({ id, title, kind, body, updatedAt }) => ({
          id, title, kind, updatedAt, preview: preview({ kind, body }), selected: selected.some((row) => row.entry_id === id),
        })),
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
      const draft = drafts(this.store).get(threadId);
      if (draft) {
        draft.revision = fresh();
        draft.selected = picked.map(({ id, updatedAt }) => ({ id, updatedAt }));
        return this.choices(threadId);
      }
      db.query(`INSERT INTO studio_chats(thread_id, revision) VALUES (?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET revision = excluded.revision`).run(threadId, fresh());
      db.query('DELETE FROM studio_selections WHERE thread_id = ?').run(threadId);
      const insert = db.query('INSERT INTO studio_selections(thread_id, entry_id) VALUES (?, ?)');
      for (const id of data.ids) insert.run(threadId, id);
      return this.choices(threadId);
    }).immediate();
  }

  configure(value: unknown) {
    const data = parse(control, value);
    return this.change(data.revision, () => {
      const enabled = this.state().enabled;
      enabled[data.tool] = data.enabled;
      this.store.db.query('UPDATE studio_controls SET duplicates = ?, completeness = ?, dreaming = ?')
        .run(Number(enabled.duplicates), Number(enabled.completeness), Number(enabled.dreaming));
    });
  }

  scan(value: unknown) {
    const data = parse(run, value);
    return this.store.db.transaction(() => {
      if (!this.state(data.revision).enabled[data.tool]) throw new LumenError('studio_disabled', 409);
      return inspect(this.store, data, this.now());
    })();
  }

  approve(value: unknown) {
    const data = parse(accept, value);
    return this.store.db.transaction(() => {
      if (!this.state(data.revision).enabled.dreaming) throw new LumenError('studio_disabled', 409);
      return acceptProposal(this.store, data, this.now());
    }).immediate();
  }
}
