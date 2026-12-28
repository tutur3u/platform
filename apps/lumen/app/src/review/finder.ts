import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError, NOT_HERE, OFFLINE_CODES } from '../errors';
import type { Counted } from '../generate/counted';
import type { GenerationService } from '../generate/service';
import { thinks } from '../llm/reply-room';
import { same } from '../models/alternative';
import { savedModel, watchModel } from '../models/saved';
import { type Batch, estimate, fill, Neighbours, neighbours, ROOM, type Room } from './context';
import { OldDismissals } from './dismissed';
import { Ideas } from './ideas';
import { buildPrompt, type Check, FORMAT, PROMPT, readReply, type ReplyItem } from './prompt';
import { readMarks, readRecords, saveMarks, type Source, writtenAt } from './records';
import type { FinderModel, FinderProgress, FinderResult, FinderSize, FinderStatus, Place } from './types';

/** Failures a smaller request can get past, such as a model that lost the format or ran out of room. */
const SMALLER = new Set(['mind_reply', 'generation_empty', 'model_output_limit', 'provider_filtered', 'provider_timeout', 'provider_error']);
const FAILURES = 3;
const ATTEMPTS = 2;
const BUSY_MS = 2_000;
const BUSY_TRIES = 90;

/** Failures from before anything was sent, so they cost nothing and count for no limit. */
export const UNSENT: ReadonlySet<string> = new Set(['generation_busy', 'suggest_no_model', 'suggest_model_changed', 'record_erased', 'local_model_left_out', 'web_ours', ...NOT_HERE, ...OFFLINE_CODES]);

type Services = {
  store: Store; relationships: RelationshipStore; generation: GenerationService;
  /** Closest records by meaning, when the workspace has embeddings. */
  meaning?: (id: string, limit: number) => string[];
  locale: () => 'en' | 'vi';
  /** After each saved request, for links that may be made without asking. */
  saved?: (startedAt: number) => void;
  now?: () => number;
};
type Snapshot = ReturnType<typeof readRecords>;
/** `erasures` tells whether a record was deleted for good since these were read. */
type Reading = Batch & { erasures: string };

/**
 * Asks the user's own model which records belong together. Every suggestion comes from its reply
 * and is checked here before it is kept: this never decides by itself that two records are related.
 * Each request is saved as it arrives, so a run can stop at any time and the next one goes on.
 */
export class ConnectionFinder {
  private readonly ideas: Ideas;
  private readonly old: OldDismissals;
  private readonly now: () => number;
  private run?: { stop: AbortController; model: FinderModel; progress: FinderProgress; done: Promise<void> };
  /** How the last run a person started ended. */
  last: FinderResult | null = null;
  get busy() { return Boolean(this.run); }
  /** The run going on now, without a look at the records. */
  get going() { return this.run && { progress: this.run.progress, model: this.run.model }; }
  /** One request at a time, whoever asks. */
  private turn: Promise<unknown> = Promise.resolve();
  /** Background tries per text, so a record no model can read does not hold up the others. */
  private readonly tries = new Map<string, number>();
  private share = 1;
  private closed = false;

  constructor(private readonly services: Services) {
    this.now = services.now ?? Date.now;
    this.ideas = new Ideas(services.store, this.now);
    this.old = new OldDismissals(services.store);
  }

  /** The model saved for connections, else the one for questions, and where it runs. */
  model(): FinderModel | null { return savedModel(this.services.store, this.services.generation, 'connect'); }

  /** For work nobody started. That was allowed for the model for questions, so one kept for connections joins in only on this computer. */
  background(): FinderModel | null {
    const [kept, asked] = [this.model(), savedModel(this.services.store, this.services.generation, 'ask')];
    return asked && kept?.place === 'device' ? kept : asked;
  }

  private waiting({ records }: Snapshot) {
    const marks = readMarks(this.services.store);
    return [...records.values()].filter((record) => marks.get(record.id) !== record.hash);
  }

  private room(model: FinderModel, share = 1): Room {
    const room = model.place === 'cloud' ? ROOM.cloud : ROOM.local;
    return { records: Math.max(2, Math.floor(room.records * share)), chars: Math.floor(room.chars * share) };
  }

  status(only?: readonly string[]): FinderStatus {
    const snapshot = readRecords(this.services.store, only);
    const waiting = this.waiting(snapshot);
    const model = this.model();
    const [cloud, local] = [ROOM.cloud, ROOM.local].map((room) => estimate(waiting, room)) as [FinderSize, FinderSize];
    const usual = !model || model.place === 'cloud';
    return {
      state: this.run ? 'running' : 'idle', model, records: waiting.length, all: snapshot.records.size,
      ...(usual ? cloud : local), otherwise: usual ? local : cloud,
      progress: this.run ? { ...this.run.progress } : null, last: this.last,
    };
  }

  /**
   * Reads everything new and changed once. The caller names the model it showed the user, so a
   * choice changed elsewhere in the meantime never sends records to a model they did not see. `picked`
   * is a checked model for this run only.
   */
  start(shown: { provider: string; model: string; place?: Place }, only?: readonly string[], picked: FinderModel | null = null) {
    if (this.closed) throw new LumenError('generation_failed', 503);
    if (this.run) throw new LumenError('suggest_running', 409);
    const model = picked ?? this.model();
    if (!model) throw new LumenError('suggest_no_model', 409);
    if (model.provider !== shown.provider || model.model !== shown.model || (shown.place && model.place !== shown.place)) throw new LumenError('suggest_model_changed', 409);
    // Work goes on for minutes, and nothing may go to a model the person has given up since.
    const still = watchModel(this.services.store, this.services.generation, model, picked ? null : 'connect');
    const stop = new AbortController();
    const progress: FinderProgress = { done: 0, total: 0, found: 0, request: 0, requests: 0, reading: 0, startedAt: this.now(), requestAt: this.now(), costUsd: 0, unpriced: 0 };
    const finish = (outcome: FinderResult['outcome'], error: string | null) => {
      this.last = { ...progress, model, at: this.now(), outcome, left: progress.total - progress.done, error };
    };
    const done = this.everything(model, still, progress, stop.signal, only).then(
      (error) => finish(error && !progress.done ? 'failed' : 'done', error),
      (error) => finish(stop.signal.aborted ? 'cancelled' : 'failed', stop.signal.aborted ? null : error instanceof LumenError ? error.code : 'generation_failed')
    ).finally(() => { this.run = undefined; });
    this.run = { stop, model, progress, done };
  }

  cancel() { this.run?.stop.abort(); }

  /** Settles when the run going on now has ended. */
  async finished() { await this.run?.done; }

  close() {
    this.closed = true;
    this.cancel();
  }

  private async everything(model: FinderModel, still: () => void, progress: FinderProgress, signal: AbortSignal, only?: readonly string[]) {
    // Answer the request that started this before reading anything.
    await Bun.sleep(0);
    await this.turn;
    const wanted = new Set(this.waiting(readRecords(this.services.store, only)).map((record) => record.id));
    progress.total = wanted.size;
    const tries = new Map<string, number>();
    let share = 1;
    let moreRoom = false;
    let failures = 0;
    let problem: string | null = null;
    let before: string | null = null;
    while (wanted.size) {
      signal.throwIfAborted();
      const snapshot = readRecords(this.services.store, only);
      // Records read or deleted elsewhere in the meantime are done as well.
      const open = new Set(this.waiting(snapshot).map((record) => record.id));
      for (const id of wanted) if (!open.has(id)) { wanted.delete(id); progress.done += 1; }
      const queue = [...wanted].filter((id) => (tries.get(id) ?? 0) < ATTEMPTS).sort((a, b) => (tries.get(a) ?? 0) - (tries.get(b) ?? 0));
      if (!queue.length) break;
      const batch = await this.batch(queue, snapshot, this.room(model, share));
      const expected = estimate([...wanted].flatMap((id) => snapshot.records.get(id) ?? []), this.room(model, share)).requests;
      Object.assign(progress, { requests: progress.request + expected, request: progress.request + 1, reading: batch.fresh.length, requestAt: this.now() });
      const charged = (cost: number | null) => { if (cost === null) progress.unpriced += 1; else progress.costUsd += cost; };
      try {
        const saved = await this.queued(() => this.ask(model, still, batch, signal, only, true, true, moreRoom, { charged }));
        failures = 0;
        before = null;
        progress.found += saved.found;
        // An edit made during the request leaves its record unread. The next run takes it.
        for (const { id } of batch.fresh) if (wanted.delete(id) && !saved.changed.has(id)) progress.done += 1;
        this.services.saved?.(progress.startedAt);
      } catch (error) {
        signal.throwIfAborted();
        problem = error instanceof LumenError ? error.code : 'generation_failed';
        failures += 1;
        // Every try at a cloud model costs money, so the same failure twice in a row ends the run.
        if (!SMALLER.has(problem) || failures >= FAILURES || (model.place === 'cloud' && problem === before)) throw error;
        before = problem;
        for (const { id } of batch.fresh) tries.set(id, (tries.get(id) ?? 0) + 1);
        // A model that spent its reply on thinking does so with fewer records too. It needs more room.
        if (problem === 'model_output_limit' && model.place === 'cloud' && thinks(model.model)) moreRoom = true;
        else share /= 2;
      }
    }
    return progress.done < progress.total ? problem : null;
  }

  /** Records the background may still read. */
  backlog() {
    if (this.run) return [];
    return this.waiting(readRecords(this.services.store)).filter((record) => (this.tries.get(record.id + record.hash) ?? 0) < ATTEMPTS);
  }

  /** One background request. The caller has checked consent and the daily limit, and says whether the person asked for it now. Those in `first` are read before others. Null when nothing waits. */
  async once(signal: AbortSignal, asks = false, counted?: Counted, within?: () => void, first?: ReadonlySet<string>) {
    const model = this.background();
    const backlog = this.backlog();
    if (!model || !backlog.length) return null;
    const watched = watchModel(this.services.store, this.services.generation, model, null);
    const still = () => {
      watched();
      const now = this.background();
      if (!now || !same(now, model)) throw new LumenError(now ? 'suggest_model_changed' : 'suggest_no_model', 409);
      within?.();
    };
    const snapshot = readRecords(this.services.store);
    const count = (record: Source) => this.tries.get(record.id + record.hash) ?? 0;
    const batch = await this.batch(backlog.sort((a, b) => Number(first?.has(b.id) ?? false) - Number(first?.has(a.id) ?? false) || count(a) - count(b)).map((record) => record.id), snapshot, this.room(model, this.share));
    try {
      const saved = await this.queued(() => this.ask(model, still, batch, signal, undefined, false, asks, false, counted));
      this.share = Math.min(1, this.share * 2);
      return { records: batch.fresh.length, found: saved.found, model: model.model };
    } catch (error) {
      if (!signal.aborted && error instanceof LumenError && SMALLER.has(error.code)) {
        for (const record of batch.fresh) this.tries.set(record.id + record.hash, count(record) + 1);
        this.share = Math.max(1 / 8, this.share / 2);
      }
      throw error;
    }
  }

  private queued<T>(work: () => Promise<T>): Promise<T> {
    const result = this.turn.then(work);
    this.turn = result.catch(() => {});
    return result;
  }

  private async batch(waiting: string[], snapshot: Snapshot, room: Room): Promise<Reading> {
    const { erasures } = this.services.store;
    const version = [...snapshot.records.values()].map((record) => record.hash).join('');
    const { db } = this.services.store;
    let last = neighbours.get(db);
    if (last?.version !== version) neighbours.set(db, last = { version, found: new Neighbours(snapshot.records.values(), this.services.meaning) });
    const batch = fill(waiting, snapshot.records, last.found, room);
    await this.recall(batch, last.found);
    this.bring(batch, snapshot);
    return { ...batch, erasures };
  }

  /** Keeps pairs dismissed under the old rules with their records, before they can be suggested again. */
  private async recall(batch: Batch, near: Neighbours) {
    const keys = this.old.keys();
    if (!keys.size) return;
    const inside = new Map([...batch.fresh, ...batch.known].map((record) => [record.id, record]));
    for (const record of batch.fresh) for (const id of near.of(record.id)) {
      const other = inside.get(id);
      if (other) this.remember(record, other, keys);
      await Bun.sleep(0);
    }
  }

  private remember(a: Source, b: Source, keys: Set<string>) {
    const row = this.ideas.pair(a.id, b.id);
    if (row && row.state !== 'open') return null;
    const old = this.old.find(a.id, b.id, keys);
    if (!old) return null;
    this.services.store.db.transaction(() => {
      this.ideas.add({ kind: old.kind, confidence: 'possible', source: a.id, target: b.id, label: '', reason: '', hashes: [a.hash, b.hash], state: 'skipped' });
      this.old.drop([old.key]);
    })();
    keys.delete(old.key);
    return old.kind;
  }

  /** Links a changed record holds are looked at together with their other end. */
  private bring(batch: Batch, { records }: Snapshot) {
    const inside = new Set([...batch.fresh, ...batch.known].map((record) => record.id));
    for (const check of this.checks(batch, records).slice(0, PROMPT.checks)) for (const id of [check.from, check.to]) {
      if (!inside.has(id)) { inside.add(id); batch.known.push(records.get(id)!); }
    }
  }

  /** Saved links whose records say something else now than when the link was made or last renamed. */
  private checks(batch: Batch, records: Map<string, Source>): Check[] {
    const { store } = this.services;
    const read = new Set(batch.fresh.map((record) => record.id));
    const rows = store.db.query(`
      SELECT source_id AS source, target_id AS target, label, updated_at AS time FROM record_relationships
      WHERE status = 'active' AND (source_id IN (SELECT value FROM json_each(?1)) OR target_id IN (SELECT value FROM json_each(?1)))
      ORDER BY updated_at DESC LIMIT 400`).all(JSON.stringify([...read])) as { source: string; target: string; label: string; time: number }[];
    const fields = new Map(store.listCollections().map((item) => [item.id, item.fields]));
    const checks = new Map<string, Check>();
    for (const row of rows) {
      const key = [row.source, row.target].sort().join('\n');
      const ends = [records.get(row.source), records.get(row.target)];
      if (checks.has(key) || !ends[0] || !ends[1] || this.keptAsIs(row.source, row.target)) continue;
      for (const end of ends) {
        if (!end || !read.has(end.id) || end.revision <= row.time) continue;
        const before = writtenAt(store, fields.get(end.collectionId)!, end.id, row.time);
        if (!before || before.hash === end.hash) continue;
        checks.set(key, { from: row.source, to: row.target, label: row.label, changed: end.id, before: `${before.title}\n${before.text}` });
        break;
      }
    }
    return [...checks.values()];
  }

  private async ask(model: FinderModel, still: () => void, batch: Reading, signal: AbortSignal, only: readonly string[] | undefined, wait: boolean, asks: boolean, moreRoom = false, counted?: Counted) {
    const { store, relationships, generation } = this.services;
    signal.throwIfAborted();
    // A reason may quote any record in the request, so nothing is asked or kept once one of them may be gone for good.
    const stale = () => batch.erasures !== store.erasures;
    const unread = { found: 0, changed: new Set(batch.fresh.map((record) => record.id)) };
    if (stale()) return unread;
    const all = new Map([...batch.fresh, ...batch.known].map((record) => [record.id, record]));
    const checks = this.checks(batch, all).slice(0, PROMPT.checks);
    const allowed = only && readRecords(store, only).records;
    const { system, prompt } = buildPrompt({ store, batch, checks, allowed, locale: this.services.locale() });
    const send = async () => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          still();
          // Gives way to a question the user is asking, so a long run never blocks the chat.
          return await generation.workspaceText({ provider: model.provider, model: model.model, operation: 'process', background: true, asks, system, prompt, format: FORMAT, effort: 'low', moreRoom, step: { task: 'links', records: [...all.keys()] }, ...counted, still: () => { still(); if (stale()) throw new LumenError('generation_busy', 409); } }, signal);
        } catch (error) {
          signal.throwIfAborted();
          // A record was deleted for good between two tries. As after one deleted during a request, these records wait for the next run.
          if (stale() && error instanceof LumenError && error.code === 'reply_stopped') return null;
          if (!wait || attempt >= BUSY_TRIES || !(error instanceof LumenError) || error.code !== 'generation_busy') throw error;
          await Bun.sleep(BUSY_MS);
          signal.throwIfAborted();
          if (stale()) return null;
        }
      }
    };
    const reply = await send();
    signal.throwIfAborted();
    if (!reply || stale()) return unread;
    const items = readReply(reply.text);
    if (!items) throw new LumenError('mind_reply', 502);
    return this.save(batch, checks, items, relationships);
  }

  private save(batch: Batch, checks: Check[], items: ReplyItem[], relationships: RelationshipStore) {
    const { store } = this.services;
    const sent = [...batch.fresh, ...batch.known];
    const fresh = new Set(batch.fresh.map((record) => record.id));
    const keys = this.old.keys();
    return store.db.transaction(() => {
      const { records } = readRecords(store);
      // Text edited while the model was reading it was not read.
      const same = (record: Source) => records.get(record.id)?.hash === record.hash;
      const changed = new Set(sent.filter((record) => !same(record)).map((record) => record.id));
      this.ideas.tidy((id) => records.get(id)?.hash);
      let found = 0;
      const seen = new Set<string>();
      for (const item of items) {
        let [left, right] = [sent[item.from - 1], sent[item.to - 1]];
        if (!left || !right || left.id === right.id || changed.has(left.id) || changed.has(right.id)) continue;
        const pair = [left.id, right.id].sort().join('\n');
        if (seen.has(pair)) continue;
        let { label } = item;
        if (item.kind === 'doubtful') {
          const check = checks.find((entry) => [entry.from, entry.to].sort().join('\n') === pair);
          if (!check || !this.active(check) || this.keptAsIs(left.id, right.id) || this.remember(left, right, keys) === 'verify') continue;
          if (check.from !== left.id) [left, right] = [right, left];
          label = check.label;
        } else {
          if (!fresh.has(left.id) && !fresh.has(right.id)) continue;
          if (item.kind === 'duplicate' && left.collectionId !== right.collectionId) continue;
          if (this.decided(left, right, relationships, keys)) continue;
        }
        seen.add(pair);
        this.ideas.add({ kind: item.kind === 'doubtful' ? 'verify' : item.kind, confidence: item.confidence,
          source: left.id, target: right.id, label, reason: item.reason, hashes: [left.hash, right.hash] });
        found += 1;
      }
      const marks = readMarks(store);
      for (const record of batch.fresh) if (!changed.has(record.id)) marks.set(record.id, record.hash);
      const live = store.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0');
      for (const id of marks.keys()) if (!records.has(id) && !live.get(id)) marks.delete(id);
      saveMarks(store, marks);
      return { found, changed };
    }).immediate();
  }

  /** The person was asked about this link before and kept it. */
  private keptAsIs(a: string, b: string) {
    const row = this.ideas.pair(a, b);
    return row?.kind === 'verify' && row.state === 'skipped';
  }

  private active(check: Check) {
    return Boolean(this.services.store.db.query("SELECT 1 FROM record_relationships WHERE source_id = ? AND target_id = ? AND label = ? AND status = 'active'")
      .get(check.from, check.to, check.label));
  }

  /** Linked already, or once linked and separated, or refused. The person's answer holds in both directions. */
  private decided(a: Source, b: Source, relationships: RelationshipStore, keys: Set<string>) {
    if (relationships.linked(a.id, b.id)) return true;
    if (this.services.store.db.query('SELECT 1 FROM record_relationships WHERE (source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?)').get(a.id, b.id, b.id, a.id)) return true;
    const row = this.ideas.pair(a.id, b.id);
    return Boolean(row && row.state !== 'open') || this.remember(a, b, keys) !== null;
  }
}
