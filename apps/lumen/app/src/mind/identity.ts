import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import type { Field } from '../domain/fields';
import { LumenError } from '../errors';
import { OldDismissals } from '../review/dismissed';
import { Ideas } from '../review/ideas';
import { readRecords } from '../review/records';
import type { Confidence } from '../review/types';
import { cleanName, type Evidence, isWord, Names, plain } from './names';
import { CONTACTS, IDENTITY, IDENTITY_NAMES, type Identity, OWNER_LABELS } from './types';

const RESULT = 'mind.identity.result';
/** A name seen as an ordinary word in this many records is no proof by itself. */
const COMMON = 5;
/** Most suggestions waiting at once, and of those the ones that are only possible. */
const WAITING = 300;
const POSSIBLE = 30;

type Saved = { record: string | null; names: string[] };
type Result = { at: number; records: number; made: string[]; more: number; partial: boolean };

const REASONS = {
  en: {
    owner: (name: string) => `${name} is one of your names, given here as the owner or author.`,
    address: (name: string, host: string) => `${name} is one of your names, and this comes from ${host}.`,
    link: (name: string, host: string) => `The text links to ${host}, and ${name} is one of your names. It does not say that the record is yours.`,
    word: (name: string) => `“${name}” is given as the owner or author. It is one of your names, but also a common word in your records.`,
    older: (name: string) => `“${name}” is given as the owner or author. It is one of your names, but it could be a common word in older records, which were not checked.`,
    doubt: (name: string) => `${name} is one of your names, given here with other words beside it. They may say that the record is not yours.`,
    other: (name: string) => `“${name}” is named as the owner or author. It is one of your names, but another contact has it too.`,
    byline: (name: string) => `“by ${name}” is on a line of its own, and ${name} is one of your names. It may not mean a person.`,
    repository: (name: string) => `The title looks like a repository of ${name}, one of your names.`,
  },
  vi: {
    owner: (name: string) => `${name} là một tên của bạn, được ghi ở đây là chủ sở hữu hoặc tác giả.`,
    address: (name: string, host: string) => `${name} là một tên của bạn, và bản ghi này đến từ ${host}.`,
    link: (name: string, host: string) => `Nội dung có liên kết tới ${host}, và ${name} là một tên của bạn. Nội dung không nói bản ghi này là của bạn.`,
    word: (name: string) => `“${name}” được ghi là chủ sở hữu hoặc tác giả. Đây là một tên của bạn, nhưng cũng là từ thường gặp trong dữ liệu.`,
    older: (name: string) => `“${name}” được ghi là chủ sở hữu hoặc tác giả. Đây là một tên của bạn, nhưng có thể là từ thường gặp trong các bản ghi cũ hơn chưa được kiểm tra.`,
    doubt: (name: string) => `${name} là một tên của bạn, được ghi ở đây cùng những từ khác. Những từ đó có thể nói bản ghi này không phải của bạn.`,
    other: (name: string) => `“${name}” được nêu là chủ sở hữu hoặc tác giả. Đây là một tên của bạn, nhưng một liên hệ khác cũng có tên này.`,
    byline: (name: string) => `Có một dòng riêng ghi “bởi ${name}”, và ${name} là một tên của bạn. Dòng này có thể không nói về người.`,
    repository: (name: string) => `Tiêu đề giống một kho mã của ${name}, một tên của bạn.`,
  },
} as const;
/** Only the words of a name, so that "@k2", "k2's mum" and "K2-Tran" all have "k2" in them. */
const spaced = (text: string) => ` ${plain(text).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `;
/**
 * After a record was deleted for good. With the person's own contact go all names they go by. While no contact is chosen,
 * as when the choice was taken back first, the names that the record held go. A damaged value goes as a whole.
 */
export function forgetIdentity(store: Store, record: string, words: string) {
  let left: Saved | undefined;
  try {
    const saved: Saved = { record: null, names: [], ...JSON.parse(store.getSetting(IDENTITY) ?? '{}') as Partial<Saved> };
    const text = spaced(words);
    const names = saved.names.filter((name) => !text.includes(spaced(name)));
    if (saved.record ? saved.record !== record : names.length === saved.names.length) return;
    if (!saved.record && names.length) left = { ...saved, names };
  } catch { /* Damaged. */ }
  store.setSetting(IDENTITY, left ? JSON.stringify(left) : null);
  store.setSetting(RESULT, null);
}

/** The name as the record has it, with an @ only when one is there. */
const shown = (evidence: Evidence) => evidence.kind === 'owner' && evidence.at ? `@${evidence.name}` : evidence.name;

/**
 * Which contact is the person using Lumen, and the names they go by. Records that give one of those names as their owner
 * or author become ordinary suggestions, so the person's own setting decides what is linked. No model is asked.
 */
export class IdentityService {
  private readonly ideas: Ideas;
  constructor(private readonly store: Store, private readonly relationships: RelationshipStore, private readonly locale: () => 'en' | 'vi', private readonly now: () => number = Date.now) {
    this.ideas = new Ideas(store, now);
  }

  private saved(): Saved { return { record: null, names: [], ...JSON.parse(this.store.getSetting(IDENTITY) ?? '{}') as Partial<Saved> }; }
  private result() { return JSON.parse(this.store.getSetting(RESULT) ?? 'null') as Result | null; }
  private states(made: string[]) {
    return new Map((this.store.db.query('SELECT id, state FROM mind_ideas WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(made)) as { id: string; state: string }[]).map((row) => [row.id, row.state]));
  }

  /**
   * How many of these were accepted, are still linked and still exist on both sides. The active links are collected once,
   * because looking them up per record costs the square of their number: all of them end at the same contact.
   */
  private linked(made: string[]) {
    return (this.store.db.query(`
      WITH linked AS (SELECT source_id, target_id FROM record_relationships WHERE status = 'active')
      SELECT COUNT(*) AS n FROM mind_ideas i
      JOIN records a ON a.id = i.source_id AND a.deleted = 0 JOIN records b ON b.id = i.target_id AND b.deleted = 0
      WHERE i.id IN (SELECT value FROM json_each(?)) AND i.state = 'accepted'
        AND ((i.source_id, i.target_id) IN (SELECT source_id, target_id FROM linked) OR (i.target_id, i.source_id) IN (SELECT source_id, target_id FROM linked))`)
      .get(JSON.stringify(made)) as { n: number }).n;
  }

  /**
   * The names another contact has too. Every contact is asked, also those too old to be among the records that are read.
   * Who it is stays out of the reason, which is kept longer than their record may be.
   */
  private shared(names: string[], me: string, fields: Field[]) {
    const found = new Set<string>();
    const wanted = names.map((name) => [name, spaced(name)] as const);
    const rows = this.store.db.query('SELECT json_extract(data, ?) AS title FROM records WHERE collection_id = ? AND deleted = 0 AND synthetic = 0 AND id != ?')
      .iterate(`$."${fields[0]?.key ?? ''}"`, CONTACTS, me) as Iterable<{ title: unknown }>;
    for (const { title } of rows) {
      const whole = spaced(String(title ?? ''));
      for (const [name, word] of wanted) if (whole.includes(word)) found.add(name);
    }
    return found;
  }

  get(): Omit<Identity, 'checking'> {
    const { record, names } = this.saved();
    const result = this.result();
    const states = [...this.states(result?.made ?? []).values()];
    return {
      record: record ? this.store.links.describe(record) : null, names,
      result: result && { at: result.at, records: result.records, found: states.length, more: result.more, partial: result.partial,
        waiting: states.filter((state) => state === 'open').length, linked: this.linked(result.made) },
    };
  }

  /** `name` makes a new contact and chooses it. */
  save(input: { record?: string | null; name?: string; names?: string[] }) {
    const { store } = this;
    return store.db.transaction(() => {
      const before = this.saved();
      const next = { ...before };
      if (input.names) {
        const names = input.names.map((name) => cleanName(name) ?? (() => { throw new LumenError('invalid_request'); })());
        next.names = [...new Map(names.map((name) => [plain(name), name])).values()].slice(0, IDENTITY_NAMES);
      }
      if (input.name !== undefined) next.record = store.createRecords(CONTACTS, [{ name: input.name }], 'user')[0]!.id;
      else if (input.record !== undefined) {
        const found = input.record === null ? null : store.links.describe(input.record);
        if (input.record !== null && found?.collectionId !== CONTACTS) throw new LumenError('not_found', 404);
        next.record = input.record;
      }
      store.setSetting(IDENTITY, JSON.stringify(next));
      if (next.record !== before.record) this.forget();
    })();
  }

  /** Drops what was suggested for someone else and is still waiting. */
  private forget() {
    for (const [id, state] of this.states(this.result()?.made ?? [])) if (state === 'open') this.store.db.query('DELETE FROM mind_ideas WHERE id = ?').run(id);
    this.store.setSetting(RESULT, null);
  }

  /** The person's answer about a pair holds, whichever way it was given. */
  private decided(a: string, b: string, old: OldDismissals) {
    return this.relationships.linked(a, b)
      || Boolean(this.store.db.query('SELECT 1 FROM record_relationships WHERE (source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?)').get(a, b, b, a))
      || old.unsure(a, b);
  }

  /** Reads every record once and keeps the suggestions in line with it. Does nothing twice for the same text. */
  check(): void {
    const { store } = this;
    const { record: me, names } = this.saved();
    const before = this.result();
    if (!me || !store.links.describe(me) || !names.length) { if (before) this.forget(); return; }
    store.db.transaction(() => {
      const { records, truncated } = readRecords(store);
      const contact = records.get(me);
      if (!contact) return;
      const finder = new Names(names);
      const fields = new Map(store.listCollections().map((item) => [item.id, item.fields]));
      const words = new Map<string, number>();
      const others = this.shared(names, me, fields.get(CONTACTS) ?? []);
      const found: { id: string; hash: string; evidence: Evidence }[] = [];
      for (const record of records.values()) {
        if (record.collectionId === CONTACTS) continue;
        const evidence = finder.find(fields.get(record.collectionId) ?? [], store.getRecord(record.id).data);
        if (evidence) found.push({ id: record.id, hash: record.hash, evidence });
        else for (const name of finder.asWords(`${record.title}\n${record.text}`)) words.set(name, (words.get(name) ?? 0) + 1);
      }

      const say = REASONS[this.locale()];
      const judge = (evidence: Evidence): { confidence: Confidence; reason: string } => {
        const name = shown(evidence);
        if (evidence.kind === 'address') return { confidence: 'clear', reason: say.address(name, evidence.host) };
        if (evidence.kind === 'link') return { confidence: 'possible', reason: say.link(name, evidence.host) };
        if (evidence.kind === 'repository') return { confidence: 'possible', reason: say.repository(name) };
        if (evidence.kind === 'owner' && evidence.doubt) return { confidence: 'possible', reason: say.doubt(name) };
        if (evidence.kind === 'owner' && evidence.at) return { confidence: 'clear', reason: say.owner(name) };
        if (others.has(evidence.name)) return { confidence: 'possible', reason: say.other(evidence.name) };
        if (evidence.kind === 'byline') return { confidence: 'possible', reason: say.byline(evidence.name) };
        if ((words.get(evidence.name) ?? 0) >= COMMON) return { confidence: 'possible', reason: say.word(evidence.name) };
        // How often a word is used is only known for the records that were read.
        if (truncated && isWord(evidence.name)) return { confidence: 'possible', reason: say.older(evidence.name) };
        return { confidence: 'clear', reason: say.owner(name) };
      };
      const old = new OldDismissals(store);
      const states = this.states(before?.made ?? []);
      const made = [...states].flatMap(([id, state]) => state === 'open' ? [] : [id]);
      const kept = new Set<string>();
      let possible = 0;
      let more = 0;
      const judged = found.map((item) => ({ ...item, ...judge(item.evidence) })).sort((a, b) => Number(b.confidence === 'clear') - Number(a.confidence === 'clear'));
      for (const { id, hash, confidence, reason } of judged) {
        const idea = this.ideas.pair(id, me);
        if (idea && idea.state !== 'open' || this.decided(id, me, old)) continue;
        const mine = idea && states.has(idea.id);
        // Someone's model already suggested this pair, and this says less.
        if (idea && !mine && confidence !== 'clear') continue;
        if (kept.size >= WAITING || (confidence === 'possible' && possible >= POSSIBLE)) { more += 1; continue; }
        if (confidence === 'possible') possible += 1;
        const label = OWNER_LABELS[this.locale()];
        const same = mine && idea.reason === reason && idea.label === label && idea.confidence === confidence && idea.source === id && idea.hashes?.[0] === hash && idea.hashes[1] === contact.hash;
        kept.add(same ? idea.id : this.ideas.add({ kind: 'connect', confidence, source: id, target: me, label, reason, hashes: [hash, contact.hash] }));
      }
      for (const [id, state] of states) if (state === 'open' && !kept.has(id)) store.db.query('DELETE FROM mind_ideas WHERE id = ?').run(id);
      store.setSetting(RESULT, JSON.stringify({ at: this.now(), records: records.size - 1, made: [...made, ...kept], more, partial: truncated } satisfies Result));
    })();
  }
}
