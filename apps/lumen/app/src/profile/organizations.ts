import { Database } from 'bun:sqlite';
import { rmSync } from 'node:fs';
import type { Store } from '../db/store';
import { withVersionContext } from '../data/history-context';
import { type Field, LIMITS, parseRecord, type RecordData, relationIds } from '../domain/fields';
import { LumenError } from '../errors';
import { followSchema } from '../facts/follow';
import { ORGANIZATION, PROFILES } from '../mind/types';
import { plain } from '../mind/names';
import { type Organization, type OrganizationList, ORGANIZATIONS, type ProjectChoice, STATUSES } from './types';

/** Which one is primary, and which one this project is about. */
export const CHOSEN = 'profile.organizations';
const text = (key: string, label: string): Field => ({ key, label, type: 'text' });
const long = (key: string, label: string): Field => ({ key, label, type: 'longtext' });

/** `role`, `about`, `goals`, `focus`, `people` and `preferences` mean what they meant when there was one organization. */
export const ORGANIZATION_FIELDS: Field[] = [
  text('name', 'Name'), long('other_names', 'Other names'), text('my_role', 'My role'),
  { key: 'status', label: 'Status', type: 'choice', options: [...STATUSES] },
  { key: 'started', label: 'Started', type: 'date' }, { key: 'ended', label: 'Ended', type: 'date' },
  long('role', 'What it does'), long('about', 'About'), long('goals', 'Goals'), long('focus', 'Current focus'),
  long('people', 'Key people'), long('projects', 'Projects'), long('preferences', 'How to write for it'),
];

/** The names an organization goes by, its own first. Other names are one on each line. */
export function namesOf(data: RecordData) {
  const all = [String(data.name ?? ''), ...String(data.other_names ?? '').split(/[\n;]/)].map((name) => name.trim()).filter(Boolean);
  return [...new Map(all.map((name) => [plain(name), name])).values()];
}
export const isPast = (data: RecordData) => data.status === 'inactive';

const filled = (value: RecordData[string] | undefined): value is NonNullable<RecordData[string]> => value !== null && value !== undefined && value !== '';
/** Whether a field can take what another one holds, as it is. */
const holds = (to: Field, from: Field) => to.type === 'text' || to.type === 'longtext' ? !['relation', 'boolean', 'number'].includes(from.type)
  : to.type === from.type && to.target === from.target && (from.options ?? []).every((option) => to.options?.includes(option));

/** Whether a value can be saved in a field. One that cannot would stop every later edit of the record. */
function fits(field: Field, value: RecordData[string]) {
  try { parseRecord([field], { [field.key]: value }); return true; } catch { return false; }
}

/**
 * The organizations the person belongs to: ordinary records in a dataset of their own, so links, history, search and
 * the graph treat them like any other. Which one is primary and which one this project is about are settings, so there is
 * never more than one of each.
 */
export class Organizations {
  /** Copies the whole database and says where. Without a way to do that nothing is moved. */
  backUp?: () => string | null;
  /** Why the move failed, until it is tried again. */
  problem?: string;
  /** The fields of the profiles when there were too many for the move. Once they change, it can work without a new start. */
  private tooMany?: number;

  constructor(private readonly store: Store) {}

  /** Whether the organization of earlier versions is still beside the personal profile. */
  private waiting() {
    return this.store.db.query('SELECT 1 FROM records WHERE id = ? AND collection_id = ? AND deleted = 0').get(ORGANIZATION, PROFILES) !== null;
  }

  /**
   * Moves the one organization of earlier versions into the dataset, with its id, links and history, after a copy of the
   * database was made. Once it is there, or when there is none, this does nothing. It is one transaction: if any of it
   * fails everything stays as it was, the organization is still listed from where it is, and the next start tries again.
   */
  adopt(): 'moved' | 'nothing' | 'failed' {
    const { store } = this;
    this.problem = undefined;
    let copy: string | null = null;
    try {
      if (!this.waiting()) return 'nothing';
      if (!this.backUp) throw new LumenError('upgrade_backup', 500);
      copy = this.backUp();
      this.verify(copy);
      const moved = store.db.transaction(() => {
        // Another process can have moved it while this one made its copy.
        if (!this.waiting()) return false;
        this.dataset();
        this.follow();
        withVersionContext(store.db, { actor: 'system', kind: 'edit' }, () => {
          const data = this.takeFields();
          store.db.query('UPDATE records SET collection_id = ? WHERE id = ? AND collection_id = ?').run(ORGANIZATIONS, ORGANIZATION, PROFILES);
          // A field can mean more here, as the role does, which was a line and is a long text. A fact of it goes on by itself then.
          followSchema(store.db, ORGANIZATIONS, store.getCollection(ORGANIZATIONS).fields, Date.now());
          if (!data) return;
          store.db.query('UPDATE records SET data = ? WHERE id = ?').run(JSON.stringify(data), ORGANIZATION);
          store.links.index({ id: ORGANIZATION, collectionId: ORGANIZATIONS, data }, store.getCollection(ORGANIZATIONS).fields);
        });
        if (!this.chosen().primary) this.choose({ primary: ORGANIZATION });
        return true;
      }).immediate();
      if (moved) return 'moved';
      rmSync(copy!, { force: true });
      return 'nothing';
    } catch (error) {
      this.problem = error instanceof LumenError ? error.code : 'internal_error';
      this.tooMany = this.problem === 'organization_room' ? store.getCollection(PROFILES).updatedAt : undefined;
      // Nothing changed, so the copy is of no use, and a move that fails at every start must not fill the disk.
      if (copy) rmSync(copy, { force: true });
      return 'failed';
    }
  }

  /** Refuses a copy that is damaged or does not hold the organization as it is now. */
  private verify(copy: string | null) {
    if (!copy) throw new LumenError('upgrade_backup', 500);
    const read = (db: Database) => (db.query('SELECT data FROM records WHERE id = ? AND deleted = 0').get(ORGANIZATION) as { data: string } | null)?.data;
    const db = new Database(copy, { readonly: true });
    try {
      const { ok } = db.query('SELECT integrity_check AS ok FROM pragma_integrity_check LIMIT 1').get() as { ok: string };
      if (ok !== 'ok' || !read(db) || read(db) !== read(this.store.db)) throw new LumenError('upgrade_backup', 500);
    } finally { db.close(); }
  }

  /**
   * Fields the person added to the profiles, or changed there, come along when the organization has something in them.
   * One that cannot share its key with a field of the dataset, or whose text is too long for it, gets a key of its own that
   * nothing else has. When all of them are more than a dataset can have, Lumen's own empty ones make room. Returns the
   * record's data when it has to change.
   */
  private takeFields() {
    const { store } = this;
    const { data } = store.getRecord(ORGANIZATION);
    const { fields } = store.getCollection(ORGANIZATIONS);
    const all = [...fields];
    const next = { ...data };
    const before = store.getCollection(PROFILES).fields;
    // The record can also hold values of fields that were taken out.
    const taken = new Set([...fields.map(({ key }) => key), ...before.map(({ key }) => key), ...Object.keys(data)]);
    const free = (key: string) => {
      let n = 2;
      while (taken.has(`${key.slice(0, 36)}_${n}`)) n += 1;
      const found = `${key.slice(0, 36)}_${n}`;
      taken.add(found);
      return { key: found, n };
    };
    for (const field of before) {
      const value = data[field.key];
      if (!filled(value)) { if (!fields.some(({ key }) => key === field.key)) delete next[field.key]; continue; }
      const there = all.find(({ key }) => key === field.key);
      if (!there) { all.push(field); continue; }
      if (holds(there, field) && fits(there, value)) continue;
      const { key, n } = free(field.key);
      const label = `${field.label.slice(0, 74)} (${n})`;
      all.push({ ...field, key, label });
      // Facts that follow the field go along. Otherwise the next edit would end them, although they are still true.
      store.db.query('UPDATE facts SET field = ?, label = ? WHERE record_id = ? AND field = ?').run(key, label, ORGANIZATION, field.key);
      delete next[field.key];
      next[key] = value;
      // It still needs a name.
      if (field.key === 'name') next.name = String(value).slice(0, 200).trim();
    }
    for (const [key, value] of Object.entries(data)) {
      const there = fields.find((field) => field.key === key);
      if (!there || !filled(value) || before.some((field) => field.key === key) || fits(there, value)) continue;
      delete next[key];
      next[free(key).key] = value;
    }
    const rows = [next, ...this.list().filter(({ id }) => id !== ORGANIZATION).map((item) => item.data)];
    for (const { key } of ORGANIZATION_FIELDS.slice(1).reverse()) {
      if (all.length <= LIMITS.fields) break;
      const at = all.findIndex((field) => field.key === key);
      if (at > 0 && !rows.some((row) => filled(row[key]))) all.splice(at, 1);
    }
    if (all.length > LIMITS.fields) throw new LumenError('organization_room');
    if (all.length !== fields.length || all.some((field, index) => field !== fields[index])) store.updateFields(ORGANIZATIONS, all);
    // An export holds what a record has, and an import takes no more values than a dataset can have fields.
    for (const key of Object.keys(next)) if (!filled(next[key]) && !all.some((field) => field.key === key)) delete next[key];
    return Object.keys(next).length !== Object.keys(data).length || Object.keys(next).some((key) => !(key in data)) ? next : null;
  }

  /** A field of any dataset that links to the organization and to nobody's profile links to the organizations from now on. */
  private follow() {
    const { store } = this;
    for (const { id, fields, kind } of store.listCollections()) {
      const pointing = fields.filter(({ type, target }) => type === 'relation' && target === PROFILES);
      if (!pointing.length || kind !== 'dataset') continue;
      const rows = (store.db.query('SELECT data FROM records WHERE collection_id = ? AND deleted = 0').all(id) as { data: string }[]).map(({ data }) => JSON.parse(data) as RecordData);
      const moved = new Set(pointing.filter(({ key }) => {
        const ids = rows.flatMap((data) => relationIds(data[key]));
        return ids.length > 0 && ids.every((item) => item === ORGANIZATION);
      }));
      if (moved.size) store.updateFields(id, fields.map((field) => moved.has(field) ? { ...field, target: ORGANIZATIONS } : field));
    }
  }

  /** The dataset, made or brought back when it is needed, with any of these fields that were taken out of it. */
  private dataset() {
    const { store } = this;
    if (!store.listCollections().some(({ id }) => id === ORGANIZATIONS)) {
      // A deleted dataset keeps its id.
      if (store.db.query('UPDATE collections SET deleted = 0 WHERE id = ?').run(ORGANIZATIONS).changes === 0) {
        // A dataset the person made themselves stays theirs. This one gets another name, so the two can be told apart.
        const taken = store.listCollections().some(({ name }) => plain(name).trim() === 'organizations');
        store.createCollection({ id: ORGANIZATIONS, name: taken ? 'My organizations' : 'Organizations', icon: 'Building2', fields: ORGANIZATION_FIELDS });
      }
    }
    const { fields } = store.getCollection(ORGANIZATIONS);
    const missing = ORGANIZATION_FIELDS.filter(({ key }) => !fields.some((field) => field.key === key));
    const room = LIMITS.fields - fields.length;
    if (missing.length && room > 0) store.updateFields(ORGANIZATIONS, [...fields, ...missing.slice(0, room)]);
  }

  list(): Organization[] {
    const rows = this.store.db.query(`SELECT r.id, r.data FROM records r JOIN collections c ON c.id = r.collection_id
      WHERE (r.collection_id = ? OR r.id = ?) AND r.deleted = 0 AND c.deleted = 0 AND r.synthetic = 0 ORDER BY r.created_at, r.rowid`)
      .all(ORGANIZATIONS, ORGANIZATION) as { id: string; data: string }[];
    return rows.map(({ id, data }) => { const parsed = JSON.parse(data) as RecordData; return { id, data: parsed, name: String(parsed.name ?? '') }; });
  }

  find(id: string) {
    const found = this.list().find((item) => item.id === id);
    if (!found) throw new LumenError('not_found', 404);
    return found;
  }

  /** Refuses a text the record's dataset has no field for, as it would be lost without a word. */
  private takes(collection: string, input: RecordData, code: string) {
    const { fields } = this.store.getCollection(collection);
    if (Object.entries(input).some(([key, value]) => filled(value) && !fields.some((field) => field.key === key))) throw new LumenError(code, 409);
  }

  create(data: RecordData & { name: string }) {
    const first = !this.list().length;
    return this.store.db.transaction(() => {
      this.dataset();
      const [record] = this.store.createRecords(ORGANIZATIONS, [{ status: 'active', ...data }], 'user');
      if (first) this.choose({ primary: record!.id });
      return record!;
    })();
  }

  save(id: string, input: RecordData) {
    // Some of its fields are only in the dataset. A move that failed waits for the next start, as each try copies the whole database,
    // or for the person to remove a field when there were too many.
    const stuck = () => this.problem && (this.tooMany === undefined || this.tooMany === this.store.getCollection(PROFILES).updatedAt);
    if (id === ORGANIZATION && this.waiting() && (stuck() || this.adopt() === 'failed')) {
      this.takes(PROFILES, input, this.tooMany === undefined ? 'organization_move' : 'organization_room');
    }
    const { data } = this.find(id);
    return this.store.db.transaction(() => {
      if (this.store.getRecord(id).collectionId === ORGANIZATIONS) { this.dataset(); this.takes(ORGANIZATIONS, input, 'organization_fields'); }
      return this.store.updateRecord(id, { ...data, ...input });
    })();
  }

  private chosen() { return JSON.parse(this.store.getSetting(CHOSEN) ?? '{}') as { primary?: string | null; project?: ProjectChoice }; }

  choose(input: { primary?: string | null; project?: ProjectChoice }) {
    if (input.primary) this.find(input.primary);
    if (input.project && input.project !== 'primary' && input.project !== 'none') this.find(input.project);
    this.store.setSetting(CHOSEN, JSON.stringify({ ...this.chosen(), ...input }));
  }

  /** What is chosen, without organizations that are gone since. */
  state(): OrganizationList {
    const organizations = this.list();
    const known = (id?: string | null) => organizations.some((item) => item.id === id);
    const chosen = this.chosen();
    const primary = known(chosen.primary) ? chosen.primary! : null;
    // Another one never takes the place of the one that was chosen here.
    const gone = Boolean(chosen.project) && chosen.project !== 'primary' && chosen.project !== 'none' && !known(chosen.project);
    const project = gone ? 'none' : chosen.project ?? 'primary';
    const active = organizations.filter(({ data }) => !isPast(data));
    // Someone with a single organization has nothing to choose.
    const current = project === 'none' ? null : project !== 'primary' ? project : primary ?? (active.length === 1 ? active[0]!.id : null);
    return { organizations, primary, project, current, ...(gone && { gone }) };
  }

  /** The organization this project is about, and the person's other ones that are not over. */
  here() {
    const { organizations, current, project } = this.state();
    return {
      current: organizations.find(({ id }) => id === current) ?? null,
      others: project === 'none' ? [] : organizations.filter(({ id, data }) => id !== current && !isPast(data)),
    };
  }
}

/** Whether a name stands at this place of a text as a whole, not as a part of a longer word. Both are in `plain` form. */
const whole = (text: string, start: number, name: string) => start >= 0 && text.startsWith(name, start)
  && !/[\p{L}\p{N}]/u.test(text[start - 1] ?? '') && !/[\p{L}\p{N}]/u.test(text[start + name.length] ?? '');
function* places(text: string, name: string) {
  if (name) for (let start = text.indexOf(name); start !== -1; start = text.indexOf(name, start + 1)) if (whole(text, start, name)) yield start;
}
export const mentions = (text: string, name: string) => !places(text, name).next().done;

/** Organizations by id, with their names in `plain` form. */
export type Known = readonly { id: string; names: readonly string[] }[];
/**
 * Which organizations a text names. "Kite Trust" names the one called that, and not another one called "Kite", so a name
 * inside a longer one of someone else does not count.
 */
export function namedIn(text: string, known: Known) {
  const said = plain(text);
  return new Set(known.filter(({ id, names }) => {
    const longer = known.filter((other) => other.id !== id).flatMap((other) => other.names);
    return names.some((name) => {
      const inside = longer.filter((long) => long.length > name.length).flatMap((long) => [...places(long, name)].map((at) => ({ long, at })));
      for (const start of places(said, name)) if (!inside.some(({ long, at }) => whole(said, start - at, long))) return true;
      return false;
    });
  }).map(({ id }) => id));
}
