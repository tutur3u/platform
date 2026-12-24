import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { cardsNaming, forgetCards } from '../chat-changes/receipts';
import { forgetGiven } from '../chat/given';
import { forgetMade, kinWith, passOn, passOnChats, savedFrom } from '../chat/kin';
import { PlanReceipts } from '../plan-card/receipts';
import { forgetPage, pageWords } from '../chat-page/note';
import { forgetTags } from '../chat-tags/note';
import { forgetLeftOut } from '../chat/left-out';
import { forgetArchived } from '../chat/archived';
import { forgetLinked } from '../chat/linked-choice';
import { forgetRepeatAnswers } from '../chat/repeat-answers';
import type { Store } from '../db/store';
import { backUpDatabase, BACKUPS_KEPT, clearLeftovers, listBackups, pruneUpgradeBackups } from '../db/upgrade-backup';
import type { Field, RecordData } from '../domain/fields';
import { rules } from '../domain/repeat-dates';
import { listLines } from '../domain/value-lists';
import { LumenError } from '../errors';
import { forgetChatFacts, forgetFactSources } from '../facts/sources';
import { GuidanceMemory } from '../guidance/memory';
import { savedBrief } from '../mind/brief';
import { forgetIdentity } from '../mind/identity';
import { forgetDismissed } from '../mind/overview';
import { forgetRead, pictures, startAgain } from '../mind/reading';
import { judged } from '../mind/terms';
import { ME, MOVED, ORGANIZATION } from '../mind/types';
import { kept } from '../mind/unchanged';
import { namesOf } from '../profile/organizations';
import { forgetPrevious } from '../profile/previous';
import { ORGANIZATIONS } from '../profile/types';
import { forgetQuestions } from '../questions/service';
import { neighbours } from '../review/context';
import { readMarks, saveMarks } from '../review/records';
import { forgetPages } from '../web/forget';
import type { DeletedRecord, EraseChat, ErasePlan, EraseResult } from './erase-types';
import { unnamedFiles } from './named-files';
import { namedIn, plainName } from './names';
import type { RawStore } from './raw-store';

const PENDING = 'erase.pending';
/** Chats whose recordings still have to go. */
const SOUNDS = 'erase.sounds';
const HASH = /^[a-f0-9]{64}$/;

type Json = Record<string, unknown>;
type LearnedRow = { id: string; turn_id: string; kind: string; payload: string; result: string | null };
/** Nobody can tell what a model's thinking, its summary, its first message or its research plan quotes, so all go from every answer the record can be in. */
const THOUGHTS = "created_at >= ? AND json_valid(activity) AND coalesce(json_type(activity, '$.summary'), json_type(activity, '$.outline'), json_type(activity, '$.thinking'), json_type(activity, '$.opening')) IS NOT NULL";
/** Every record that goes, given as one JSON list. */
const IDS = '(SELECT value FROM json_each(?1))';

/**
 * Removes one record with everything Lumen kept about it, and with it the deleted records a move left of it.
 * A normal delete keeps the versions so that it can be undone. This cannot be undone.
 */
export class Eraser {
  private readonly db;

  constructor(private readonly home: string, private readonly store: Store, private readonly raw: RawStore,
    private readonly sounds?: { chats(): Map<string, number>; removeChat(chat: string): number }) {
    this.db = store.db;
  }

  plan(id: string): ErasePlan {
    return this.db.transaction(() => {
      if (!this.db.query('SELECT 1 FROM records WHERE id = ?').get(id)) throw new LumenError('not_found', 404);
      const { ids, after } = this.whole(id);
      const all = JSON.stringify(ids);
      const made = this.made(ids);
      const titles = this.titles(ids);
      const count = (sql: string, ...values: (string | number)[]) => (this.db.query(sql).get(...values) as { n: number }).n;
      const originals = this.originals(ids);
      const since = Math.min(made, ...originals.map((item) => item.ts));
      const named = namedIn(titles, true);
      const plan: Omit<ErasePlan, 'token'> = {
        id, title: this.titles([id])[0] ?? '',
        versions: count('SELECT count(*) AS n FROM record_versions WHERE record_id = ?', id),
        moved: ids.slice(1).map((left) => ({ ...this.place(left), versions: count('SELECT count(*) AS n FROM record_versions WHERE record_id = ?', left) })),
        links: count(`SELECT count(*) AS n FROM (SELECT DISTINCT source_id, target_id, field, label FROM link_versions WHERE source_id IN ${IDS} OR target_id IN ${IDS})`, all),
        learned: this.learned(ids).length,
        facts: count(`SELECT count(*) AS n FROM facts WHERE record_id IN ${IDS}`, all),
        suggestions: count(`SELECT count(*) AS n FROM mind_ideas WHERE source_id IN ${IDS} OR target_id IN ${IDS}`, all) + this.quoted(all, named).length,
        advice: this.advised(ids, named),
        search: count(`SELECT count(*) AS n FROM embeddings WHERE record_id IN ${IDS}`, all) > 0,
        summary: pictures(this.store).some((brief) => brief.ts >= made || brief.points?.some(({ record }) => record && ids.includes(record))),
        thoughts: count(`SELECT count(*) AS n FROM chat_turns WHERE ${THOUGHTS}`, made),
        originals: originals.map(({ id, title, bytes, shared }) => ({ id, title, bytes, shared })),
        chats: this.chats(ids, titles),
        stays: {
          moved: after.map((other) => this.place(other)),
          snapshots: this.db.query(`SELECT s.id, s.ts, coalesce(json_extract(s.body, '$.collection.name'), '') AS name FROM dataset_snapshots s
            WHERE EXISTS (SELECT 1 FROM json_each(?1) WHERE instr(s.body, value)) ORDER BY s.ts DESC`).all(all) as { id: string; ts: number; name: string }[],
          backups: listBackups(this.home).filter((item) => item.createdAt >= since).map(({ name, createdAt }) => ({ name, createdAt })),
          backupsKept: BACKUPS_KEPT,
          files: this.files(all),
          originals: this.copies(originals),
          mentions: this.mentions(all, titles),
        },
      };
      // The list shows how many facts go. If one of them changed since, the person looks again.
      const facts = this.db.query(`SELECT id, updated_at FROM facts WHERE record_id IN ${IDS} ORDER BY id`).values(all);
      return { ...plan, token: createHash('sha256').update(JSON.stringify([plan, facts])).digest('hex') };
    })();
  }

  erase(id: string, input: { token: string; chats: string[]; backup: boolean }): EraseResult {
    let ids = [id];
    this.db.transaction(() => {
      const plan = this.plan(id);
      if (plan.token !== input.token) throw new LumenError('erase_changed', 409);
      if (input.chats.some((chat) => !plan.chats.some((item) => item.id === chat))) throw new LumenError('invalid_request');
      const run = (sql: string, ...values: (string | null)[]) => this.db.query(sql).run(...values);

      ({ ids } = this.whole(id));
      const all = JSON.stringify(ids);
      const made = this.made(ids);
      const named = namedIn(this.titles(ids), true);
      const linked = new Map(ids.map((one) => [one, this.linked(one)]));
      const versions = new Map(ids.map((one) => [one, (this.db.query('SELECT data FROM record_versions WHERE record_id = ?').all(one) as { data: string }[]).map((row) => row.data)]));
      const facts = this.db.query(`SELECT record_id, value FROM facts WHERE record_id IN ${IDS}`).all(all) as { record_id: string; value: string }[];
      const organization = this.organization(ids);
      const none = !savedBrief(this.store);
      const files = this.removeOriginals(ids);
      const settle = passOnChats(this.db, input.chats, ids);
      for (const chat of input.chats) {
        forgetChatFacts(this.db, chat);
        run('DELETE FROM chat_threads WHERE id = ?', chat);
      }
      settle();
      forgetRepeatAnswers(this.store, named);
      forgetArchived(this.store);
      forgetLinked(this.store);
      forgetLeftOut(this.store, ids);
      forgetGiven(this.store, ids, named);
      forgetPage(this.store, ids);
      forgetTags(this.store, ids);
      forgetPages(this.store, this.titles(ids), made);
      forgetMade(this.db, ids);
      run(`DELETE FROM facts WHERE record_id IN ${IDS}`, all);
      // Facts of other records keep their value, but not the words taken from these.
      forgetFactSources(this.db, ids);
      this.db.query(`UPDATE chat_turns SET activity = json_remove(activity, '$.summary', '$.outline', '$.thinking', '$.opening') WHERE ${THOUGHTS}`).run(made);
      const cards = cardsNaming(this.db, named);
      // A card can be about several records, and has words of all of them. The others still have to lead to its message.
      const about = [...this.learned(ids).map(({ row }) => row.turn_id), ...cards.map(({ turn }) => turn)];
      const others = passOn(this.db, about, ids, about);
      this.removeLearned(ids);
      forgetCards(this.db, cards);
      others();
      run(`DELETE FROM mind_ideas WHERE source_id IN ${IDS} OR target_id IN ${IDS}`, all);
      for (const idea of this.quoted(all, named)) run('UPDATE mind_ideas SET reason = ?, label = ? WHERE id = ?', '', named(idea.label) ? '' : idea.label, idea.id);
      for (const event of this.db.query("SELECT id, detail FROM mind_events WHERE kind = 'linked' AND detail != ''").all() as { id: number; detail: string }[]) {
        if (named(event.detail)) this.db.query('UPDATE mind_events SET detail = NULL WHERE id = ?').run(event.id);
      }
      this.forgetFiles(all);
      // That files were moved names none of them.
      run(`UPDATE mind_events SET record_id = NULL, detail = CASE WHEN kind = 'updated' AND detail = '${MOVED}' THEN detail END WHERE record_id IN ${IDS}`, all);
      run(`UPDATE mind_events SET other_id = NULL, detail = NULL WHERE other_id IN ${IDS}`, all);
      run(`DELETE FROM record_relationships WHERE source_id IN ${IDS} OR target_id IN ${IDS}`, all);
      for (const one of ids) this.store.links.remove(one);
      // Last of the links: the triggers above write one more version for each.
      run(`DELETE FROM link_versions WHERE source_id IN ${IDS} OR target_id IN ${IDS}`, all);
      run(`DELETE FROM record_versions WHERE record_id IN ${IDS}`, all);
      run(`DELETE FROM records WHERE id IN ${IDS}`, all);
      new PlanReceipts(this.store).sweep();
      // The new picture comes from a selection, so what was read is not read again.
      if (plan.summary) startAgain(this.store, 'deleted', Date.now(), ids);
      else forgetRead(this.store, Date.now(), ids);
      // Questions made from the data quote records, and are made again from what is left.
      forgetQuestions(this.store);
      // Steps dismissed from an older summary may name the record too. A summary that stays is older than the record.
      forgetDismissed(this.store, { suggested: plan.summary || none,
        profile: ids.includes(ME) ? 'me' : organization ? 'organization' : undefined });
      const marks = readMarks(this.store);
      for (const one of ids) {
        const said = versions.get(one)!;
        forgetIdentity(this.store, one, [...said.flatMap((data) => Object.values(JSON.parse(data) as RecordData)),
          ...facts.filter((fact) => fact.record_id === one).map((fact) => fact.value)].join('\n'));
        new GuidanceMemory(this.store).forget(one, named, linked.get(one)!, said.join(' '));
        forgetPrevious(this.store, one, named);
      }
      if (ids.filter((one) => marks.delete(one)).length) saveMarks(this.store, marks);
      // Kept until done, so a crash after this point cannot leave an original behind.
      this.store.setSetting(PENDING, JSON.stringify([...new Set([...this.pending() ?? [], ...files])]));
      if (this.sounds && input.chats.length) this.store.setSetting(SOUNDS, JSON.stringify([...new Set([...this.silent(), ...input.chats])]));
      // Work that read the record before this may not send it or save its result.
      this.store.markErasure();
    }).immediate();
    // What this process kept in memory would hold the words until something reads it again.
    this.store.tellErased({ records: ids, chats: input.chats });
    kept.delete(this.db);
    judged.clear();
    neighbours.delete(this.db);
    rules.clear();
    const finished = this.finish();
    if (!input.backup) return { ok: true, erased: this.store.erased, finished };
    try {
      const backup = backUpDatabase(this.home);
      if (backup) pruneUpgradeBackups(this.home, backup);
      return { ok: true, erased: this.store.erased, finished, backup: backup && basename(backup) };
    } catch {
      return { ok: true, erased: this.store.erased, finished, backup: null };
    }
  }

  /** Deletes the files of erased originals and the old pages in SQLite's log. Runs again at every start until it worked. */
  finish(): boolean {
    const quiet = this.clearSounds();
    const cleared = this.clearFiles() && quiet;
    try {
      clearLeftovers(this.home);
      this.raw.clearParts();
      return cleared;
    } catch {
      return false;
    }
  }

  private silent() { return JSON.parse(this.store.getSetting(SOUNDS) ?? '[]') as string[]; }

  private clearSounds(): boolean {
    if (!this.sounds) return true;
    try {
      const chats = this.silent();
      for (const chat of chats) this.sounds.removeChat(chat);
      if (chats.length) this.store.setSetting(SOUNDS, null);
      return true;
    } catch {
      return false;
    }
  }

  private clearFiles(): boolean {
    try {
      const files = this.pending();
      if (!files) return true;
      this.db.transaction(() => {
        // The same bytes may have been imported again since.
        for (const hash of files) if (!this.db.query('SELECT 1 FROM raw_blobs WHERE hash = ?').get(hash)) rmSync(this.raw.path(hash), { force: true });
      }).immediate();
      const log = this.db.query('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number };
      if (log.busy) return false;
      this.store.setSetting(PENDING, null);
      return true;
    } catch {
      return false;
    }
  }

  /** Records that were deleted but can still be read from their versions, newest first. */
  deleted(limit: number) {
    const { n: total } = this.db.query('SELECT count(*) AS n FROM records WHERE deleted = 1').get() as { n: number };
    const rows = this.db.query(`
      SELECT r.id, r.collection_id AS collectionId, r.updated_at AS deletedAt, c.name, c.fields, c.deleted AS gone,
        (SELECT max(id) FROM record_versions WHERE record_id = r.id) AS version,
        (SELECT data FROM record_versions WHERE record_id = r.id AND deleted = 0 ORDER BY id DESC LIMIT 1) AS data
      FROM records r JOIN collections c ON c.id = r.collection_id
      WHERE r.deleted = 1 ORDER BY r.updated_at DESC, r.rowid DESC LIMIT ?`).all(limit) as
      { id: string; collectionId: string; deletedAt: number; name: string; fields: string; gone: number; version: number | null; data: string | null }[];
    const records = rows.map(({ id, collectionId, deletedAt, name, fields, gone, version, data }): DeletedRecord => ({
      id, collectionId, deletedAt, collection: name, title: data ? titleOf(fields, data) : '', version: gone || !data ? null : version,
    }));
    return { total, records };
  }

  private pending() {
    const saved = this.store.getSetting(PENDING);
    if (!saved) return null;
    try {
      const files = JSON.parse(saved) as string[];
      if (Array.isArray(files) && files.every((hash) => HASH.test(hash))) return files;
    } catch { /* Looked up again below. */ }
    // The list is damaged. What it named is every original that no input uses any more.
    if (!existsSync(this.raw.directory)) return [];
    return readdirSync(this.raw.directory).filter((name) => HASH.test(name) && !this.db.query('SELECT 1 FROM raw_blobs WHERE hash = ?').get(name));
  }

  /**
   * The record, the deleted records that a move or its Undo left of it, and what took the place of one of them. Such a
   * deletion names a version of the record that stood there afterwards. One that was brought back since is on its own again.
   */
  private whole(id: string): { ids: string[]; after: string[] } {
    const places = this.db.query(`
      SELECT v.record_id AS left, p.record_id AS place FROM records r
      JOIN record_versions v ON v.id = (SELECT max(id) FROM record_versions WHERE record_id = r.id)
      JOIN record_versions p ON p.id = v.base_version AND p.record_id != v.record_id
      WHERE r.deleted = 1 AND v.deleted = 1`).all() as { left: string; place: string }[];
    const ids = new Set([id]);
    // A set also visits what is added to it on the way.
    for (const one of ids) for (const { left, place } of places) if (place === one) ids.add(left);
    return { ids: [...ids], after: [...new Set(places.filter(({ left, place }) => ids.has(left) && !ids.has(place)).map(({ place }) => place))] };
  }

  private place(id: string) {
    const { dataset } = this.db.query('SELECT c.name AS dataset FROM records r JOIN collections c ON c.id = r.collection_id WHERE r.id = ?').get(id) as { dataset: string };
    return { title: this.titles([id])[0] ?? '', dataset };
  }

  /** When the first of them was made. */
  private made(ids: string[]) {
    return (this.db.query(`SELECT min(created_at) AS at FROM records WHERE id IN ${IDS}`).get(JSON.stringify(ids)) as { at: number }).at;
  }

  private advised(ids: string[], named: (text: string) => boolean) {
    const memory = new GuidanceMemory(this.store);
    const others = new Set(ids.flatMap((id) => memory.adviceAbout(id, named, this.linked(id))));
    return [...others].filter((id) => !ids.includes(id)).length;
  }

  /** Every record it was ever linked with. */
  private linked(id: string) {
    const rows = this.db.query(['link_versions', 'links', 'record_relationships'].map((table) => `
      SELECT source_id AS a, target_id AS b FROM ${table} WHERE source_id = ?1 OR target_id = ?1`).join(' UNION ')).all(id) as { a: string; b: string | null }[];
    return new Set(rows.flatMap(({ a, b }) => [a, b]).filter((other): other is string => Boolean(other) && other !== id));
  }

  /** Suggestions between two other records whose words name this one. */
  private quoted(all: string, named: (text: string) => boolean) {
    return (this.db.query(`SELECT id, label, reason FROM mind_ideas WHERE source_id NOT IN ${IDS} AND target_id NOT IN ${IDS} AND (reason != '' OR label != '')`).all(all) as
      { id: string; label: string; reason: string }[]).filter((idea) => named(idea.reason) || named(idea.label));
  }

  /** The same bytes under another dataset: that import is its own, and stays. */
  private copies(originals: { id: string; hash: string }[]) {
    return this.db.query(`SELECT i.title, coalesce(c.name, '') AS dataset FROM raw_inputs i LEFT JOIN collections c ON c.id = i.collection_id
      WHERE i.hash IN (SELECT value FROM json_each(?)) AND i.id NOT IN (SELECT value FROM json_each(?)) ORDER BY i.rowid`)
      .all(JSON.stringify(originals.map((item) => item.hash)), JSON.stringify(originals.map((item) => item.id))) as { title: string; dataset: string }[];
  }

  /** Other records whose text names it. Once it was deleted, their links only keep the words. */
  private mentions(all: string, titles: string[]) {
    const names = new Set(titles.map(plainName));
    const rows = this.db.query(`SELECT source_id AS source, label, target_id AS target FROM links
      WHERE source_id NOT IN ${IDS} AND label NOT IN ${IDS} AND (target_id IN ${IDS} OR target_id IS NULL)`)
      .all(all) as { source: string; label: string; target: string | null }[];
    return new Set(rows.filter((row) => row.target || names.has(plainName(row.label).trim())).map((row) => row.source)).size;
  }

  /** An organization stays one after a normal delete, after a move to another dataset, and also where earlier versions kept it. */
  private organization(ids: string[]) {
    return this.db.query(`SELECT 1 FROM records WHERE id IN ${IDS} AND (id = ?2 OR collection_id = ?3)`).get(JSON.stringify(ids), ORGANIZATION, ORGANIZATIONS) !== null;
  }

  /** Every title the records had, the newest of the first one first. With them the other names of an organization, as they are read and as they were typed, as texts use those too. */
  private titles(ids: string[]) {
    const organization = this.organization(ids);
    return [...new Set(ids.flatMap((id) => {
      const { fields } = this.db.query('SELECT c.fields FROM records r JOIN collections c ON c.id = r.collection_id WHERE r.id = ?').get(id) as { fields: string };
      const rows = this.db.query('SELECT data FROM record_versions WHERE record_id = ? AND deleted = 0 ORDER BY id DESC').all(id) as { data: string }[];
      const others = organization ? rows.map((row) => JSON.parse(row.data) as RecordData).flatMap((data) => [...namesOf(data), ...listLines('names', String(data.other_names ?? '')).map((name) => name.trim())]) : [];
      return [...rows.map((row) => titleOf(fields, row.data)).filter(Boolean), ...others];
    }))];
  }

  /**
   * Files a text of the records shows, now or in an earlier version. Any id in it counts, as it does for the other records
   * that show the file, so no way of writing the block is missed.
   */
  private blockFiles(all: string) {
    const rows = this.db.query(`SELECT data FROM record_versions WHERE record_id IN ${IDS}`).all(all) as { data: string }[];
    return [...new Set(rows.flatMap(({ data }) => [...data.matchAll(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/g)].map(([found]) => found)))];
  }

  /**
   * A file is shared when something else still uses it: another record, a fact, or a text that waits for an answer. A second
   * draft from the file this record was made from holds the record's own words, so it keeps nothing.
   */
  private originals(ids: string[]) {
    const all = JSON.stringify(ids);
    const found = this.db.query(`
      SELECT i.id, i.hash, i.title, i.ts, b.bytes,
        EXISTS (SELECT 1 FROM record_versions v WHERE v.raw_id = i.id AND v.record_id NOT IN ${IDS})
          OR EXISTS (SELECT 1 FROM raw_reviews r WHERE r.raw_id = i.id AND (r.record_id NOT IN ${IDS} OR (r.record_id IS NULL AND r.state = 'review'
            AND NOT EXISTS (SELECT 1 FROM record_versions o WHERE o.raw_id = i.id AND o.record_id IN ${IDS})
            AND NOT EXISTS (SELECT 1 FROM raw_reviews o WHERE o.raw_id = i.id AND o.record_id IN ${IDS} AND o.state = 'accepted'))))
          OR EXISTS (SELECT 1 FROM fact_sources s JOIN facts f ON f.id = s.fact_id WHERE s.ref = i.id AND f.record_id NOT IN ${IDS}) AS shared
      FROM raw_inputs i JOIN raw_blobs b ON b.hash = i.hash
      WHERE i.id IN (SELECT raw_id FROM record_versions WHERE record_id IN ${IDS} UNION SELECT raw_id FROM raw_reviews WHERE record_id IN ${IDS}
        UNION SELECT s.ref FROM fact_sources s JOIN facts f ON f.id = s.fact_id WHERE s.kind = 'import' AND f.record_id IN ${IDS}
        UNION SELECT value FROM json_each(?2))
      ORDER BY i.rowid`).all(all, JSON.stringify(this.blockFiles(all))) as { id: string; hash: string; title: string; ts: number; bytes: number; shared: number }[];
    const own = unnamedFiles(found.filter((item) => !item.shared).map((item) => item.id), () => this.db.query(`
      SELECT data FROM record_versions WHERE record_id NOT IN ${IDS}
      UNION ALL SELECT data FROM raw_reviews WHERE state = 'review' AND (record_id IS NULL OR record_id NOT IN ${IDS})`).iterate(all) as Iterable<{ data: string }>);
    return found.map((item) => ({ ...item, shared: !own.has(item.id) }));
  }

  private removeOriginals(ids: string[]) {
    const files: string[] = [];
    for (const { id: rawId, hash, shared } of this.originals(ids)) {
      if (shared) continue;
      this.db.query('DELETE FROM raw_inputs WHERE id = ?').run(rawId);
      if (this.db.query('DELETE FROM raw_blobs WHERE hash = ?1 AND NOT EXISTS (SELECT 1 FROM raw_inputs WHERE hash = ?1)').run(hash).changes) files.push(hash);
    }
    this.db.query(`DELETE FROM raw_reviews WHERE record_id IN ${IDS}`).run(JSON.stringify(ids));
    return files;
  }

  private learned(ids: string[]) {
    const rows = this.db.query(`SELECT id, turn_id, kind, payload, result FROM learning_items
      WHERE EXISTS (SELECT 1 FROM json_each(?1) WHERE instr(payload, value) OR instr(coalesce(result, ''), value))`).all(JSON.stringify(ids)) as LearnedRow[];
    return rows.map((row) => ({ row, payload: JSON.parse(row.payload) as Json, result: JSON.parse(row.result ?? '{}') as Json }));
  }

  /** A fact that became another record is that record's origin, so it only stops naming this one. */
  private removeLearned(ids: string[]) {
    for (const { row, payload, result } of this.learned(ids)) {
      const others = Array.isArray(result.records) && result.records.length > 0 && !ids.some((id) => (result.records as unknown[]).includes(id));
      if (row.kind === 'fact' && others) {
        const subjects = (payload.subjects as string[]).filter((item) => !ids.includes(item));
        this.db.query('UPDATE learning_items SET payload = ? WHERE id = ?').run(JSON.stringify({ ...payload, subjects }), row.id);
      } else this.db.query('DELETE FROM learning_items WHERE id = ?').run(row.id);
    }
  }

  private chats(ids: string[], titles: string[]): EraseChat[] {
    const named = namedIn(titles, false);
    const learned = new Set(this.learned(ids).map(({ row }) => row.turn_id));
    const plans = new Set((this.db.query('SELECT turn_id FROM chat_plans WHERE EXISTS (SELECT 1 FROM json_each(?1) WHERE instr(state, value))').all(JSON.stringify(ids)) as { turn_id: string }[]).map((row) => row.turn_id));
    const saved = savedFrom(this.db).filter(({ record }) => ids.includes(record)).map(({ turn }) => turn);
    // Through a card, a learned item, a source saved from it or a fact read in it, a record belongs to every copy of that message, in whichever chat the item is.
    const kin = kinWith(this.db, ids, new Set([...learned, ...plans, ...saved]));
    /** By chat, the messages about it. One that was emptied when its question was edited counts as the one in its place. */
    const found = new Map<string, Set<string>>();
    // The ids of what an answer left out, or was sent, of the page it was asked on and of what was opened in it are no words of the chat. What that page was filtered by is.
    const turns = this.db.query(`SELECT id, coalesce(receipt_for, id) AS place, thread_id, question, answer, sources, coalesce(CASE WHEN json_valid(activity) THEN json_remove(activity, '$.leftOut', '$.given', '$.recalled', '$.page', '$.tags', '$.shown', '$.copied', '$.kin') ELSE activity END, '') AS activity,
      CASE WHEN json_valid(activity) AND json_extract(activity, '$.page.asked.kind') = 'dataset' THEN activity ELSE '' END AS page FROM chat_turns`).iterate() as
      Iterable<{ id: string; place: string; thread_id: string; question: string; answer: string; sources: string; activity: string; page: string }>;
    for (const turn of turns) {
      if (ids.some((id) => turn.sources.includes(id)) || kin(turn.id) || named(`${turn.question}\n${turn.answer}\n${turn.activity}\n${turn.page && pageWords(turn.page)}`)) {
        found.set(turn.thread_id, (found.get(turn.thread_id) ?? new Set()).add(turn.place));
      }
    }
    const threads = this.db.query('SELECT id, title, scope, updated_at AS updatedAt FROM chat_threads ORDER BY updated_at DESC').all() as
      { id: string; title: string; scope: string; updatedAt: number }[];
    const sounds = this.sounds?.chats();
    return threads.flatMap(({ id: thread, title, scope, updatedAt }) => found.has(thread) || ids.some((id) => scope.includes(id)) || named(title)
      ? [{ id: thread, title, updatedAt, messages: found.get(thread)?.size ?? 0, ...(sounds?.has(thread) ? { recordings: sounds.get(thread) } : {}) }] : []);
  }

  private files(all: string) {
    const uploads = join(this.home, 'uploads') + sep;
    return (this.db.query(`SELECT f.path, s.name AS source, s.path AS root FROM mind_files f JOIN mind_sources s ON s.id = f.source_id
      WHERE f.record_id IN ${IDS} AND s.kind != 'upload' ORDER BY f.path`).all(all) as { path: string; source: string; root: string }[])
      .map(({ path, source, root }) => ({ path, source, uploaded: root.startsWith(uploads) }));
  }

  /** A connected file keeps its row, so that the next look at the folder does not bring the record back. */
  private forgetFiles(all: string) {
    this.db.query(`UPDATE mind_events SET detail = NULL WHERE EXISTS (SELECT 1 FROM mind_files f
      WHERE f.record_id IN ${IDS} AND f.source_id = mind_events.source_id AND f.path = mind_events.detail)`).run(all);
    this.db.query(`DELETE FROM mind_files WHERE record_id IN ${IDS} AND source_id IN (SELECT id FROM mind_sources WHERE kind = 'upload')`).run(all);
    this.db.query(`UPDATE mind_files SET text_hash = NULL, state = CASE state WHEN 'missing' THEN state ELSE 'skipped' END, reason = 'mind_deleted'
      WHERE record_id IN ${IDS}`).run(all);
  }
}

function titleOf(fields: string, data: string) {
  const [first] = JSON.parse(fields) as Field[];
  return first ? String((JSON.parse(data) as RecordData)[first.key] ?? '').trim() : '';
}
