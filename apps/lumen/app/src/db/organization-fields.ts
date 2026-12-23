import { movedKeys } from '../data/moved-fields';
import { type Field, parseRecord, type RecordData } from '../domain/fields';
import { LumenError } from '../errors';
import { ORGANIZATION, ORGANIZATIONS, PARENT, PROFILES } from '../mind/types';
import { RELATIONSHIPS } from '../profile/types';
import type { Store } from './store';

/** The field that says what an organization is to the person. */
export const RELATIONSHIP = 'relationship';
type Settings = Pick<Store, 'db' | 'getSetting'>;

/**
 * Which of the later fields Lumen added to the dataset of organizations. The person can have a field of their own with
 * the same key, and what stands in it says nothing about belonging. It cannot be seen from the field itself, as the person
 * can change its choices, its type or take it out. `as` is the key that values from before Lumen's field got, and `until`
 * the last version of any record from that time.
 */
export type OurFields = Record<string, { as: string; until: number } | true>;
export const OUR_FIELDS = 'profile.organizations.fields';
export const ourFields = (store: Settings) => JSON.parse(store.getSetting(OUR_FIELDS) ?? '{}') as OurFields;

const isRelationship = ({ key, type, options }: Field) => key === RELATIONSHIP && type === 'choice' && RELATIONSHIPS.every((option) => options?.includes(option));
/** Whether what stands under `relationship` says what an organization is to the person. */
export const saysRelationship = (store: Settings, fields: readonly Field[]) => fields.some(isRelationship) || RELATIONSHIP in ourFields(store);

/** Refuses to take away a choice of Lumen's field that a record still has: nobody could edit that record any more. */
export function checkChoices(store: Settings, id: string, before: readonly Field[], after: readonly Field[]) {
  const next = after.find(({ key }) => key === RELATIONSHIP);
  if (id !== ORGANIZATIONS || next?.type !== 'choice' || !saysRelationship(store, before)) return;
  const used = (store.db.query("SELECT DISTINCT json_extract(data, '$.relationship') AS value FROM records WHERE collection_id = ? AND deleted = 0").all(id) as { value: unknown }[]).map(({ value }) => value);
  const had = before.find(({ key }) => key === RELATIONSHIP);
  const lost = used.filter((value) => value !== null && value !== '' && !next.options?.includes(String(value)));
  // A value that no choice had before is not lost by this change.
  if (lost.some((value) => had?.type !== 'choice' || had.options?.includes(String(value)))) throw new LumenError('organization_choice', 409);
}

/**
 * Which key each value of the one organization of earlier versions got when it moved into the dataset, where its own key was
 * taken. An older version of it that comes back puts its values in the same places.
 */
export const MOVED_KEYS = 'profile.organizations.moved';

/** Whether a record stands among the organizations now, also when it is deleted. */
const isOrganization = (store: Settings, id: string) => store.db.query('SELECT 1 FROM records WHERE id = ? AND collection_id = ?').get(id, ORGANIZATIONS) !== null;

/** Whether a value can be saved in a field. One that cannot would stop every later edit of the record. */
export function fits(field: Field, value: RecordData[string]) {
  try { parseRecord([field], { [field.key]: value }); return true; } catch { return false; }
}

/**
 * Whether a value is, or was at some time, a choice of the field that says what an organization is. Only such a value can
 * become a choice again. Any other is text of a record, which has to go with the record when that is deleted for good.
 */
export function wasChoice(store: Settings, value: string) {
  if (RELATIONSHIPS.some((option) => option === value)) return true;
  const rows = store.db.query('SELECT DISTINCT fields FROM collection_versions WHERE collection_id = ?').all(ORGANIZATIONS) as { fields: string }[];
  return rows.some(({ fields }) => (JSON.parse(fields) as Field[]).some(({ key, type, options }) => key === RELATIONSHIP && type === 'choice' && options?.includes(value)));
}

/**
 * What stands in Lumen's field for a value that is none of its choices now. A choice that was taken out comes back if there
 * is room, and anything else is "other": whatever it says, the person does not just belong to it. Null when neither can be.
 */
export function choiceFor(store: Settings & Pick<Store, 'getCollection' | 'updateFields'>, value: RecordData[string]) {
  const { fields } = store.getCollection(ORGANIZATIONS);
  const field = fields.find(({ key }) => key === RELATIONSHIP)!;
  const options = field.options ?? [];
  const room = field.type === 'choice' && options.length < 30;
  const choice = room && typeof value === 'string' && value.length <= 80 && value === value.trim() && wasChoice(store, value) ? value : 'other';
  if (room && !options.includes(choice)) store.updateFields(ORGANIZATIONS, fields.map((item) => item === field ? { ...item, options: [...options, choice] } : item));
  return fits(store.getCollection(ORGANIZATIONS).fields.find(({ key }) => key === RELATIONSHIP)!, choice) ? choice : null;
}

/**
 * An older version as it can come back. What the person had written in a field of their own before Lumen's stays theirs.
 * A value that its field cannot take, now that the field is another one, gets a key of its own and is kept there, so the
 * record can be edited. A client brings back its choice, if that was taken out since and there is room for it.
 */
export function comingBack(store: Settings & Pick<Store, 'getCollection' | 'updateFields'>, recordId: string, version: { id: number; collectionId: string; data: RecordData }): RecordData {
  // One from before it moved here is of the dataset of profiles, or the first one here, which still has the keys from there.
  // Anything that is not an organization now keeps all it had.
  if (!isOrganization(store, recordId)) return version.data;
  const { renamed, until } = movedKeys(store.db, recordId);
  const before = version.collectionId === PROFILES || version.id < until;
  if (!before && version.collectionId !== ORGANIZATIONS) return version.data;
  const data = { ...version.data };
  const empty = (key: string) => (data[key] ?? '') === '';
  const ours = ourFields(store);
  const { fields } = store.getCollection(ORGANIZATIONS);
  const moved = before && recordId === ORGANIZATION ? { ...Object.fromEntries(renamed), ...JSON.parse(store.getSetting(MOVED_KEYS) ?? '{}') as Record<string, string> } : {};
  const taken = new Set([...fields.map(({ key }) => key), ...Object.keys(data), ...Object.values(moved)]);
  const free = (key: string) => {
    let n = 2;
    while (taken.has(`${key.slice(0, 36)}_${n}`)) n += 1;
    const found = `${key.slice(0, 36)}_${n}`;
    taken.add(found);
    return found;
  };
  for (const key of new Set([...Object.keys(moved), RELATIONSHIP, PARENT])) {
    const mine = ours[key];
    // One from before the move never has a value of Lumen's, also when it was written after the dataset got its field.
    const theirs = mine && mine !== true ? (before || version.id <= mine.until) && mine.as : before && mine;
    if (data[key] === undefined || (!moved[key] && !theirs)) continue;
    const value = data[key];
    delete data[key];
    // It still needs a name.
    if (key === 'name') data.name = String(value ?? '').slice(0, 200).trim();
    if (value === null || value === '') continue;
    // Where nothing says which field it was, the value is kept under a key that no field has.
    const to = moved[key] ?? (typeof theirs === 'string' && empty(theirs) ? theirs : free(key));
    if (!empty(to)) data[free(to)] = data[to]!;
    data[to] = value;
  }
  for (const [index, field] of fields.entries()) {
    const { key } = field;
    const value = data[key]!;
    if (empty(key) || fits(field, value)) continue;
    let left: RecordData[string] = null;
    if (key === RELATIONSHIP && saysRelationship(store, fields)) {
      left = choiceFor(store, value);
      // Nothing else can stand there. The person can still choose something.
      if (left === null || left === value) continue;
    } else if (index === 0) {
      left = String(value).slice(0, 200).trim();
      if (!fits(field, left)) continue;
    }
    data[free(key)] = value;
    data[key] = left;
  }
  return data;
}
