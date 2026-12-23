import { createHash } from 'node:crypto';
import type { Store } from '../db/store';
import { redactStoredText } from '../secrets/redact';
import type { Kind } from './types';

/**
 * Suggestions dismissed before a model made them were kept as a hash of the whole finding: the
 * two records at their revision and the evidence of the old text rules. A hash cannot be turned
 * back into a pair, so a pair is looked up by hashing every evidence that could have been written.
 * This only finds what the user already refused. It never suggests anything.
 */
const SETTING = 'graph.review.dismissed';
/** When the first pass over records with such dismissals ran. */
const SINCE = 'graph.review.dismissed.since';
type Fact = { kind: string; value: string };
const fact = (kind: string, value: string): Fact => ({ kind, value });
const none: Fact[] = [];

function* connects(): Generator<string> {
  const shared = [none, ...['phrases', 'topics'].flatMap((name) => Array.from({ length: 9 }, (_, n) => [fact('shared', `${name}:${n + 1}`)]))];
  const common = [none, ...Array.from({ length: 9 }, (_, n) => [fact('neighbor', `common:${n + 1}`)])];
  const names = [none, ...['mutual', 'left-names-right'].flatMap((value) => [[fact('mention', value)], [fact('mention', value), fact('title', 'unique-multiword')]])];
  for (const name of names) for (const email of [none, [fact('shared', 'email')]]) {
    for (const strong of name.length === 2 ? [true] : email.length ? [false, true] : [false]) {
      for (const url of [none, [fact('shared', 'url')]]) for (const topic of shared) for (const near of common) {
        const evidence = [...name, ...email, ...url, ...topic, ...near];
        if (evidence.length) yield `"strong":${strong},"evidence":${JSON.stringify(evidence)}}`;
      }
    }
  }
}
function* duplicates(): Generator<string> {
  for (const same of [none, [fact('duplicate', 'same-content')]]) for (const email of [none, [fact('shared', 'email')]]) {
    yield `"strong":false,"evidence":${JSON.stringify([fact('duplicate', 'same-title'), ...same, ...email])}}`;
  }
}
function* doubts(link: { id: string; revision: number; label: string }): Generator<string> {
  for (const edited of ['', 'both-edited', 'left-edited', 'right-edited']) for (const weak of [none, [fact('missing', 'label'), fact('missing', 'support')]]) {
    const evidence = [...(edited ? [fact('changed', edited)] : none), ...weak];
    if (evidence.length) yield `"strong":false,"evidence":${JSON.stringify(evidence)},"link":${JSON.stringify(link)}}`;
  }
}

export class OldDismissals {
  private endings?: { connect: string[]; duplicate: string[] };
  constructor(private readonly store: Store) {}

  keys() { return new Set<string>(JSON.parse(this.store.getSetting(SETTING) ?? '[]') as string[]); }

  /**
   * Whether this pair may be one the user refused before dismissals were kept by pair. An edit since then hides
   * which pair a key was for, so while any is left, records from that time are only linked by the user.
   */
  unsure(a: string, b: string) {
    if (!this.keys().size) return false;
    const { store } = this;
    const since = Number(store.getSetting(SINCE)) || Date.now();
    if (!store.getSetting(SINCE)) store.setSetting(SINCE, String(since));
    const { n } = store.db.query('SELECT count(*) AS n FROM records WHERE id IN (?, ?) AND created_at <= ?').get(a, b, since) as { n: number };
    return n === 2;
  }

  /** Forgets keys that were restored, or are now kept with their pair. */
  drop(keys: Iterable<string>) {
    const kept = this.keys();
    for (const key of keys) kept.delete(key);
    this.store.setSetting(SETTING, kept.size ? JSON.stringify([...kept]) : null);
  }

  /** Which of the old rules' findings about this pair was dismissed, and its key. */
  find(a: string, b: string, keys: Set<string>): { key: string; kind: Kind } | null {
    if (!keys.size) return null;
    this.endings ??= { connect: [...connects()], duplicate: [...duplicates()] };
    const { store } = this;
    const item = (id: string) => {
      const row = store.db.query('SELECT updated_at, synthetic FROM records WHERE id = ? AND deleted = 0').get(id) as { updated_at: number; synthetic: number } | null;
      const record = row && store.links.describe(id);
      if (!row || !record) return null;
      const schema = store.db.query('SELECT updated_at FROM collections WHERE id = ?').get(record.collectionId) as { updated_at: number };
      return { schema: schema.updated_at, json: JSON.stringify({ id, title: redactStoredText(record.title).slice(0, 200), collectionId: record.collectionId, revision: row.updated_at, synthetic: Boolean(row.synthetic) }) };
    };
    const [one, two] = [item(a), item(b)];
    if (!one || !two) return null;
    for (const [left, right, source, target] of [[one, two, a, b], [two, one, b, a]] as const) {
      const links = (store.db.query('SELECT id, updated_at AS revision, label FROM record_relationships WHERE source_id = ? AND target_id = ?')
        .all(source, target) as { id: string; revision: number; label: string }[]).map((link) => ({ ...link, label: redactStoredText(link.label) }));
      for (const [kind, endings] of [['connect', this.endings.connect], ['duplicate', this.endings.duplicate], ['verify', links.flatMap((link) => [...doubts(link)])]] as const) {
        const start = createHash('sha256').update(`[{"kind":"${kind}","left":${left.json},"right":${right.json},`);
        for (const ending of endings) {
          const key = start.copy().update(`${ending},${left.schema},${right.schema}]`).digest('hex');
          if (keys.has(key)) return { key, kind };
        }
      }
    }
    return null;
  }
}
