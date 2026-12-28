import type { Store } from '../db/store';
import type { Place } from '../review/types';
import type { SavedReply } from './advice';

/** A fact or suggestion the person answered: `yes` when they accepted it. */
export interface Answer { key: string; yes?: true;
  /** What a model's suggestion said, so it is not made again in other words. */
  text?: string;
  /** The records that suggestion rested on. */
  basis?: string[] }
/** `version` is the state of the record the model read. Older versions of Lumen saved the model without its provider and place. */
export interface SavedReplyOf extends SavedReply { version: string; model: string; provider?: string; place?: Place; at: number }
export interface Saved { answers: Answer[]; advice?: SavedReplyOf }

const PREFIX = 'guidance.';
const KEPT = 200;
/** What was dismissed for good stays, however much is answered after it. */
const INSIGHT = 'insight:';
const LASTING = 1_000;

/** One setting per record, so opening a record reads only its own. */
export class GuidanceMemory {
  constructor(private readonly store: Store) {}

  read(id: string): Saved {
    const value = this.store.getSetting(PREFIX + id);
    return value ? JSON.parse(value) as Saved : { answers: [] };
  }

  write(id: string, saved: Saved) {
    const { store } = this;
    store.db.transaction(() => {
      const lasting = saved.answers.filter(({ key }) => key.startsWith(INSIGHT));
      const answers = [...lasting.slice(-LASTING), ...saved.answers.filter(({ key }) => !key.startsWith(INSIGHT)).slice(-KEPT)];
      store.setSetting(PREFIX + id, answers.length || saved.advice ? JSON.stringify({ ...saved, answers }) : null);
      // Nothing said about a record outlives it.
      store.db.query(`DELETE FROM meta WHERE key GLOB 'setting.${PREFIX}*' AND NOT EXISTS (
        SELECT 1 FROM records WHERE id = substr(meta.key, ?) AND deleted = 0)`).run(`setting.${PREFIX}`.length + 1);
    })();
  }

  /** Hides what was answered. A restart does not bring it back. */
  answer(id: string, items: Answer[]) {
    if (!items.length) return;
    const saved = this.read(id);
    const keys = new Set(items.map(({ key }) => key));
    const said = new Map(saved.advice?.items.map(({ key, text, basis }) => [key, { text, basis }]));
    const added = items.map((item) => ({ ...item, ...said.get(item.key) }));
    this.write(id, { ...saved, answers: [...saved.answers.filter(({ key }) => !keys.has(key)), ...added] });
  }

  advise(id: string, advice: SavedReplyOf) { this.write(id, { ...this.read(id), advice }); }

  /** Accepting a suggestion changes the record, but not because it says something new. */
  follow(id: string, from: string, to: string) {
    const saved = this.read(id);
    if (from !== to && saved.advice?.version === from) this.write(id, { ...saved, advice: { ...saved.advice, version: to } });
  }

  /**
   * Other records whose saved suggestions may repeat this one: they name it, rest on it, or were linked to it when a model
   * read them. A suggestion that was answered still counts, as its words are kept.
   */
  adviceAbout(id: string, named: (text: string) => boolean, linked: Set<string>) {
    return this.others(id).filter((row) => this.repeats(row, id, named, linked)
      || row.saved.answers.some(({ text, basis }) => text !== undefined && (linked.has(row.id) || basis?.includes(id) || named(text)))).map((row) => row.id);
  }

  private repeats({ id: other, saved: { advice } }: { id: string; saved: Saved }, id: string, named: (text: string) => boolean, linked: Set<string>) {
    return Boolean(advice) && (linked.has(other) || JSON.stringify(advice).includes(id)
      || [...advice!.items.flatMap((item) => [item.text, item.why, item.label ?? '']), ...advice!.questions].some(named));
  }

  /**
   * Drops everything said on this record, and what was said about it on others. An answer loses its words and keeps its key,
   * so the step stays hidden. The key is a hash, except where it holds a day: such an answer goes when `data`, all that this
   * record ever said, has that day.
   */
  forget(id: string, named: (text: string) => boolean, linked: Set<string>, data: string) {
    this.store.db.query('DELETE FROM meta WHERE key = ?').run(`setting.${PREFIX}${id}`);
    for (const row of this.others(id)) {
      const { id: other, saved: { advice, answers } } = row;
      const gone = this.repeats(row, id, named, linked);
      const about = gone || linked.has(other);
      const kept = answers.filter(({ key, basis }) => {
        const day = /^(?:birth|ai:date):.*(\d{2}-\d{2})$/.exec(key)?.[1];
        return !key.includes(id) && !(day && (about || basis?.includes(id) || data.includes(day)));
      }).map(({ text, basis, ...answer }) => {
        // Without a basis, an earlier version kept it and nobody knows what it rested on.
        if (text === undefined || !basis || about || basis.includes(id) || named(text)) return answer;
        return { ...answer, text, basis };
      });
      if (gone || JSON.stringify(kept) !== JSON.stringify(answers)) this.write(other, { ...(advice && !gone && { advice }), answers: kept });
    }
  }

  private others(id: string) {
    const rows = this.store.db.query(`SELECT substr(key, ?) AS id, value FROM meta WHERE key GLOB 'setting.${PREFIX}*'`)
      .all(`setting.${PREFIX}`.length + 1) as { id: string; value: string }[];
    return rows.filter((row) => row.id !== id).map((row) => ({ id: row.id, saved: JSON.parse(row.value) as Saved }));
  }

  restore(id: string, keys: string[]) {
    const saved = this.read(id);
    this.write(id, { ...saved, answers: saved.answers.filter(({ key }) => !keys.includes(key)) });
  }
}
