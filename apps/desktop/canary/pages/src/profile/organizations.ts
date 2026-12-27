import { Database } from 'bun:sqlite';
import { rmSync } from 'node:fs';
import { choiceFor, fits, MOVED_KEYS, OUR_FIELDS, ourFields, RELATIONSHIP, saysRelationship, wasChoice } from '../db/organization-fields';
import { hasParent } from '../db/parents';
import type { Store } from '../db/store';
import { withVersionContext } from '../data/history-context';
import { type Field, LIMITS, type RecordData, relationIds } from '../domain/fields';
import { listLines, listWords } from '../domain/value-lists';
import { LumenError } from '../errors';
import { followSchema, renameFacts } from '../facts/follow';
import { ORGANIZATION, PARENT, PROFILES } from '../mind/types';
import { plain } from '../mind/names';
import { isOwn, type Organization, type OrganizationList, ORGANIZATIONS, type ProjectChoice, type Relationship, RELATIONSHIPS, STATUSES } from './types';

/** Which one is primary, and which one this project is about. */
export const CHOSEN = 'profile.organizations';
const text = (key: string, label: string): Field => ({ key, label, type: 'text' });
const long = (key: string, label: string): Field => ({ key, label, type: 'longtext' });

/** `role`, `about`, `goals`, `focus`, `people` and `preferences` mean what they meant when there was one organization. */
export const ORGANIZATION_FIELDS: Field[] = [
  text('name', 'Name'), long('other_names', 'Other names'),
  { key: RELATIONSHIP, label: 'Relationship', type: 'choice', options: [...RELATIONSHIPS] },
  { key: PARENT, label: 'Part of', type: 'relation', target: ORGANIZATIONS }, text('my_role', 'My role'),
  { key: 'status', label: 'Status', type: 'choice', options: [...STATUSES] },
  { key: 'started', label: 'Started', type: 'date' }, { key: 'ended', label: 'Ended', type: 'date' },
  long('role', 'What it does'), long('about', 'About'), long('goals', 'Goals'), long('focus', 'Current focus'),
  long('people', 'Key people'), long('projects', 'Projects'), long('preferences', 'How to write for it'),
];

/** One line of the other names as it is read: a link by its words, and without the sign of a list item. */
export const nameIn = (line: string) => (listWords(line) || line).trim();
/** The names an organization goes by, its own first. Other names are one on each line. */
export function namesOf(data: RecordData) {
  const all = [String(data.name ?? '').trim(), ...listLines('names', String(data.other_names ?? '')).map(nameIn)].filter(Boolean);
  return [...new Map(all.map((name) => [plain(name), name])).values()];
}
/** Whether one is part of another, directly or through others. */
export function partOf(organizations: readonly Pick<Organization, 'id' | 'parent'>[], id: string, whole: string) {
  const above = new Map(organizations.map((item) => [item.id, item.parent]));
  for (let next = above.get(id); next; next = above.get(next)) if (next === whole) return true;
  return false;
}
export const isPast = (data: RecordData) => data.status === 'inactive';

const filled = (value: RecordData[string] | undefined): value is NonNullable<RecordData[string]> => value !== null && value !== undefined && value !== '';
/** Whether a field can take what another one holds, as it is. */
const holds = (to: Field, from: Field) => to.type === 'text' || to.type === 'longtext' ? !['relation', 'boolean', 'number'].includes(from.type)
  : to.type === from.type && to.target === from.target && (from.options ?? []).every((option) => to.options?.includes(option));

/** Fields that came later than the dataset itself. */
const ADDED = [RELATIONSHIP, PARENT];

/**
 * The organizations the person belongs to or works with: ordinary records in a dataset of their own, so links, history,
 * search and the graph treat them like any other. `relationship` says which it is, and only those they belong to are ever
 * taken for theirs. Which one is primary and which one this project is about are settings, so there is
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
    const moved: Record<string, string> = {};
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
      const there = all.find(({ key }) => key === field.key);
      if (!filled(value)) {
        if (!there) delete next[field.key];
        // What was known of it earlier is not about the field of the same key here, so it keeps its own name.
        else if (!holds(there, field)) store.db.query('UPDATE facts SET field = NULL WHERE record_id = ? AND field = ?').run(ORGANIZATION, field.key);
        continue;
      }
      if (!there) { all.push(field); continue; }
      if (!ADDED.includes(field.key) && holds(there, field) && fits(there, value)) continue;
      const { key, n } = free(field.key);
      const label = `${field.label.slice(0, 74)} (${n})`;
      all.push({ ...field, key, label });
      // Facts that follow the field go along. Otherwise the next edit would end them, although they are still true.
      renameFacts(store.db, ORGANIZATION, field.key, { key, label });
      delete next[field.key];
      next[key] = value;
      moved[field.key] = key;
      // It still needs a name.
      if (field.key === 'name') next.name = String(value).slice(0, 200).trim();
    }
    for (const [key, value] of Object.entries(data)) {
      const there = fields.find((field) => field.key === key);
      if (!there || !filled(value) || before.some((field) => field.key === key) || (!ADDED.includes(key) && fits(there, value))) continue;
      delete next[key];
      next[moved[key] = free(key).key] = value;
    }
    // An older version of it that comes back needs the same places.
    store.setSetting(MOVED_KEYS, Object.keys(moved).length ? JSON.stringify(moved) : null);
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
    this.addFields(missing.slice(0, LIMITS.fields - fields.length));
  }

  /**
   * Adds fields to the dataset. Records can still hold values under these keys, from a field that was taken out. Those of
   * Lumen's own field count again, with the choices the person had added. What was never a choice is text of that record: it
   * gets a key of its own, and the record says "other". Those of a field the person had made themselves
   * stay theirs: they get a key of their own, so they neither say whether the person belongs to an organization nor stop
   * it from being edited.
   */
  private addFields(missing: Field[]) {
    const { store } = this;
    const { db } = store;
    if (!missing.length && this.marked()) return;
    const ours = ourFields(store);
    withVersionContext(db, { actor: 'system', kind: 'edit' }, () => {
      const { until } = db.query('SELECT coalesce(max(id), 0) AS until FROM record_versions').get() as { until: number };
      const added = missing.map((field) => {
        const { key } = field;
        const theirs = ADDED.includes(key) && !(key in ours);
        const as = this.freeKey(key);
        const rows = (db.query("SELECT id, data FROM records WHERE collection_id = ?1 AND deleted = 0 AND json_extract(data, '$.' || ?2) IS NOT NULL").all(ORGANIZATIONS, key) as { id: string; data: string }[])
          .map(({ id, data }) => ({ id, data: JSON.parse(data) as RecordData })).filter(({ data }) => filled(data[key]));
        const said = key === RELATIONSHIP && !theirs ? [...new Set(rows.map(({ data }) => String(data[key])))].filter((value) => !field.options!.includes(value) && value.length <= 80 && value === value.trim() && wasChoice(store, value)) : [];
        const whole = said.length ? { ...field, options: [...field.options!, ...said].slice(0, 30) } : field;
        for (const { id, data } of rows) {
          if (!theirs && fits(whole, data[key]!)) continue;
          const { [key]: value, ...rest } = data;
          // What cannot be a choice still says that the person does not just belong to it.
          db.query('UPDATE records SET data = ? WHERE id = ?').run(JSON.stringify({ ...rest, [as]: value, ...(key === RELATIONSHIP && !theirs && { [key]: 'other' }) }), id);
        }
        if (theirs) ours[key] = { as, until };
        return whole;
      });
      if (added.length) store.updateFields(ORGANIZATIONS, [...store.getCollection(ORGANIZATIONS).fields, ...added]);
      // A dataset can also come with these fields, from a copy of the data.
      const { fields } = store.getCollection(ORGANIZATIONS);
      if (!(RELATIONSHIP in ours) && saysRelationship(store, fields)) ours[RELATIONSHIP] = true;
      if (!(PARENT in ours) && hasParent(fields)) ours[PARENT] = true;
      store.setSetting(OUR_FIELDS, JSON.stringify(ours));
    });
  }

  /** Whether it is written down for each of Lumen's later fields in the dataset that it is Lumen's. */
  private marked() {
    const ours = ourFields(this.store);
    const { fields } = this.store.getCollection(ORGANIZATIONS);
    return (RELATIONSHIP in ours || !saysRelationship(this.store, fields)) && (PARENT in ours || !hasParent(fields));
  }

  /** The later fields the dataset has no field for, as many as there is room for. */
  private later() {
    const { fields } = this.store.getCollection(ORGANIZATIONS);
    return ORGANIZATION_FIELDS.filter(({ key }) => ADDED.includes(key) && !fields.some((field) => field.key === key)).slice(0, LIMITS.fields - fields.length);
  }

  /** A key like this one that no field, record or older version of a record has. */
  private freeKey(key: string) {
    const { db } = this.store;
    const taken = new Set(this.store.getCollection(ORGANIZATIONS).fields.map((field) => field.key));
    const held = (name: string) => ['records', 'record_versions'].some((table) => db.query(`SELECT 1 FROM ${table} WHERE collection_id = ?1 AND json_type(data, '$.' || ?2) IS NOT NULL LIMIT 1`).get(ORGANIZATIONS, name));
    let n = 2;
    while (taken.has(`${key.slice(0, 36)}_${n}`) || held(`${key.slice(0, 36)}_${n}`)) n += 1;
    return `${key.slice(0, 36)}_${n}`;
  }

  /**
   * Gives a dataset from before clients and parts of an organization the fields for them, so they can be used there too.
   * Nothing else in it changes. Without room, or with a field of the person's own that has the key, it stays as it is, and
   * saving a client says so.
   */
  widen() {
    const { store } = this;
    if (!store.listCollections().some(({ id }) => id === ORGANIZATIONS)) return;
    // Another process, such as the MCP server, can change the dataset at the same time, so it is read again inside.
    if (this.later().length || !this.marked()) store.db.transaction(() => this.addFields(this.later())).immediate();
    if (this.unchosen().length) store.db.transaction(() => this.settle()).immediate();
  }

  /** Records whose relationship is none of the choices of Lumen's field. Version 53 let the person take out one that was used. */
  private unchosen() {
    const { fields } = this.store.getCollection(ORGANIZATIONS);
    const field = fields.find(({ key }) => key === RELATIONSHIP);
    if (field?.type !== 'choice' || !saysRelationship(this.store, fields)) return [];
    return (this.store.db.query("SELECT id, data FROM records WHERE collection_id = ?1 AND deleted = 0 AND json_extract(data, '$.relationship') IS NOT NULL").all(ORGANIZATIONS) as { id: string; data: string }[])
      .map(({ id, data }) => ({ id, data: JSON.parse(data) as RecordData })).filter(({ data }) => filled(data[RELATIONSHIP]) && !fits(field, data[RELATIONSHIP]!));
  }

  /** Makes them editable again: a choice that was taken out comes back, and any other text gets a key of its own beside "other". */
  private settle() {
    const { store } = this;
    const as = this.freeKey(RELATIONSHIP);
    withVersionContext(store.db, { actor: 'system', kind: 'edit' }, () => {
      for (const { id, data: { [RELATIONSHIP]: value, ...rest } } of this.unchosen()) {
        const choice = choiceFor(store, value!);
        if (choice === null || choice === value) continue;
        store.db.query('UPDATE records SET data = ? WHERE id = ?').run(JSON.stringify({ ...rest, [as]: value, [RELATIONSHIP]: choice }), id);
      }
    });
  }

  list(): Organization[] {
    const rows = this.store.db.query(`SELECT r.id, r.data, r.collection_id AS place FROM records r JOIN collections c ON c.id = r.collection_id
      WHERE (r.collection_id = ? OR r.id = ?) AND r.deleted = 0 AND c.deleted = 0 AND r.synthetic = 0 ORDER BY r.created_at, r.rowid`)
      .all(ORGANIZATIONS, ORGANIZATION) as { id: string; data: string; place: string }[];
    const fields = rows.some(({ place }) => place === ORGANIZATIONS) ? this.store.getCollection(ORGANIZATIONS).fields : [];
    const known = saysRelationship(this.store, fields);
    const parts = hasParent(fields);
    const items = rows.map(({ id, data, place }) => {
      const parsed = JSON.parse(data) as RecordData;
      const said = known && place === ORGANIZATIONS ? parsed[RELATIONSHIP] : null;
      // Whatever else it says, also something that is no choice of the field, it does not say that the person belongs to it.
      const relationship: Relationship = filled(said) ? RELATIONSHIPS.find((item) => item === said) ?? 'other' : 'member';
      return { id, data: parsed, name: String(parsed.name ?? ''), relationship, parent: parts && place === ORGANIZATIONS ? relationIds(parsed[PARENT])[0] ?? null : null };
    });
    const above = new Map(items.map(({ id, parent }) => [id, parent]));
    // One whose parent is gone stands by itself. Nothing that is written makes a loop, and one that came some other way ends here.
    return items.map((item) => {
      const seen = new Set([item.id]);
      let next = item.parent;
      while (next && above.has(next) && !seen.has(next)) { seen.add(next); next = above.get(next)!; }
      return item.parent && above.has(item.parent) && next !== item.id ? item : { ...item, parent: null };
    });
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
    if (collection !== ORGANIZATIONS) return;
    const said = input[RELATIONSHIP];
    if ((filled(said) && !saysRelationship(this.store, fields)) || (filled(input[PARENT]) && !hasParent(fields))) throw new LumenError('organization_taken', 409);
    // The person took this choice out of the field, and chooses it again now.
    const field = fields.find(({ key }) => key === RELATIONSHIP);
    if (filled(said) && field?.type === 'choice' && !field.options!.includes(String(said)) && wasChoice(this.store, String(said))) this.store.updateFields(ORGANIZATIONS, fields.map((item) => item === field ? { ...item, options: [...item.options!, String(said)] } : item));
  }

  /** Belonging to an organization needs no field: it is what an organization without one says. */
  private meant({ [RELATIONSHIP]: said, ...input }: RecordData, own: boolean): RecordData {
    if (said === undefined) return input;
    const { fields } = this.store.getCollection(ORGANIZATIONS);
    const there = fields.some(({ key }) => key === RELATIONSHIP) && saysRelationship(this.store, fields);
    return own && said === 'member' && !there ? input : { ...input, [RELATIONSHIP]: said };
  }

  create(data: RecordData & { name: string }) {
    const first = !this.list().some(isOwn);
    return this.store.db.transaction(() => {
      this.dataset();
      const input = this.meant(data, true);
      this.takes(ORGANIZATIONS, input, 'organization_fields');
      const [record] = this.store.createRecords(ORGANIZATIONS, [{ status: 'active', ...input }], 'user');
      if (first && isOwn(this.find(record!.id))) this.choose({ primary: record!.id });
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
    return this.store.db.transaction(() => {
      let changes = input;
      if (this.store.getRecord(id).collectionId === ORGANIZATIONS) {
        this.dataset();
        changes = this.meant(input, isOwn(this.find(id)));
        this.takes(ORGANIZATIONS, changes, 'organization_fields');
      }
      return this.store.updateRecord(id, { ...this.find(id).data, ...changes });
    })();
  }

  private chosen() { return JSON.parse(this.store.getSetting(CHOSEN) ?? '{}') as { primary?: string | null; project?: ProjectChoice }; }

  choose(input: { primary?: string | null; project?: ProjectChoice }) {
    const project = input.project === 'primary' || input.project === 'none' ? null : input.project;
    for (const id of [input.primary, project]) if (id && !isOwn(this.find(id))) throw new LumenError('organization_own', 409);
    this.store.setSetting(CHOSEN, JSON.stringify({ ...this.chosen(), ...input }));
  }

  /** What is chosen, without organizations that are gone since or that the person does not belong to. */
  state(): OrganizationList {
    // What stands in a field of the person's own under these keys is not shown as what an organization is to them, or part of.
    const organizations = this.list().map((item) => {
      const { [RELATIONSHIP]: said, [PARENT]: whole, ...data } = item.data;
      return { ...item, data: { ...data, ...(said !== undefined && (!isOwn(item) || said === 'member') && { [RELATIONSHIP]: said }), ...(whole !== undefined && item.parent && { [PARENT]: whole }) } };
    });
    const own = organizations.filter(isOwn);
    const known = (id?: string | null) => own.some((item) => item.id === id);
    const chosen = this.chosen();
    const primary = known(chosen.primary) ? chosen.primary! : null;
    // Another one never takes the place of the one that was chosen here.
    const gone = Boolean(chosen.project) && chosen.project !== 'primary' && chosen.project !== 'none' && !known(chosen.project);
    const project = gone ? 'none' : chosen.project ?? 'primary';
    const active = own.filter(({ data }) => !isPast(data));
    // Someone with a single organization has nothing to choose.
    const current = project === 'none' ? null : project !== 'primary' ? project : primary ?? (active.length === 1 ? active[0]!.id : null);
    return { organizations, primary, project, current, ...(gone && { gone }) };
  }

  /** The organization this project is about, and the person's other ones that are not over. */
  here() {
    const { organizations, current, project } = this.state();
    return {
      current: organizations.find(({ id }) => id === current) ?? null,
      others: project === 'none' ? [] : organizations.filter((item) => item.id !== current && isOwn(item) && !isPast(item.data)),
    };
  }
}

/** Whether a name stands at this place of a text as a whole, not as a part of a longer word. Both are in `plain` form. */
const whole = (text: string, start: number, name: string) => start >= 0 && text.startsWith(name, start)
  && !/[\p{L}\p{N}]/u.test(text[start - 1] ?? '') && !/[\p{L}\p{N}]/u.test(text[start + name.length] ?? '');
function* places(text: string, name: string) {
  if (name) for (let start = text.indexOf(name); start !== -1; start = text.indexOf(name, start + 1)) if (whole(text, start, name)) yield start;
}
/** A text in `plain` form without these names. A name inside a longer word stays. */
export const withoutNames = (text: string, names: readonly string[]) => [...names].sort((a, b) => b.length - a.length)
  .reduce((left, name) => [...places(left, name)].reverse().reduce((rest, at) => `${rest.slice(0, at)} ${rest.slice(at + name.length)}`, left), plain(text));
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
