// Whose the fields "relationship" and "parent" of the organizations are, whatever happens to them. Lumen's say what an
// organization is to the person. A field the person made themselves says nothing about it.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { HistoryStore } from '../src/data/history';
import type { Field } from '../src/domain/fields';
import { ORGANIZATION_FIELDS } from '../src/profile/organizations';
import type { Organization, OrganizationList } from '../src/profile/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
const options = { keychain: memoryKeychain(), logsPath: ':memory:' };
beforeEach(() => { data = temporaryHome(); app = openApp(data.home, options); });
afterEach(() => { app.close(); data.cleanup(); });
const reopen = () => { app.close(); app = openApp(data.home, options); };

const DATASET = 'mind-organizations';
const PATH = '/api/profile/organizations';
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const outcome = async (work: () => unknown) => { try { await work(); return 'worked'; } catch (error) { return (error as { code: string }).code; } };
const list = () => call<OrganizationList>('GET', PATH);
const relations = async () => (await list()).organizations.map(({ name, relationship }) => [name, relationship]);
const text = (key: string, label: string): Field => ({ key, label, type: 'text' });
const old = ORGANIZATION_FIELDS.filter(({ key }) => key !== 'relationship' && key !== 'parent');
const dataset = (...extra: Field[]) => app.store.createCollection({ id: DATASET, name: 'Organizations', fields: [...old, ...extra] });
const add = (row: object) => app.store.createRecords(DATASET, [row], 'user')[0]!.id;
const fields = () => app.store.getCollection(DATASET).fields;
const change = (work: (all: Field[]) => Field[]) => call('PATCH', `/api/collections/${DATASET}`, { fields: work(fields()) });
const choices = (work: (all: string[]) => string[]) => (all: Field[]) => all.map((field) => field.key === 'relationship' ? { ...field, options: work(field.options!) } : field);
const get = (id: string) => app.store.getRecord(id).data;

describe('a client stays a client', () => {
  let client: string;
  beforeEach(async () => {
    await call('POST', PATH, { name: 'Fernlight Studio' });
    client = (await call<Organization>('POST', PATH, { name: 'Harbor Trams', relationship: 'client' })).id;
    await call('PUT', `${PATH}/${client}`, { focus: 'The northern line' });
  });
  const still = async () => {
    expect(await relations()).toEqual([['Fernlight Studio', 'member'], ['Harbor Trams', 'client']]);
    expect(app.mind.profiles.context()).not.toContain('northern');
    expect(await outcome(() => call('PUT', `${PATH}/chosen`, { primary: client }))).toBe('organization_own');
    expect(await outcome(() => call('PUT', `${PATH}/${client}`, { my_role: 'Consultant' }))).toBe('worked');
    expect(get(client).relationship).toBe('client');
  };

  for (const [what, work] of [
    ['a choice nobody uses is removed', choices((all) => all.filter((item) => item !== 'supplier'))],
    ['one nobody uses is renamed', choices((all) => all.map((item) => item === 'other' ? 'friend' : item))],
    ['the choices are in another order, with one more', choices((all) => ['investor', ...all].reverse())],
    ['the field gets another name', (all: Field[]) => all.map((field) => field.key === 'relationship' ? { ...field, label: 'What it is to me' } : field)],
    ['the field becomes a text', (all: Field[]) => all.map((field) => field.key === 'relationship' ? text('relationship', 'Relationship') : field)],
    ['the field is removed', (all: Field[]) => all.filter(({ key }) => key !== 'relationship')],
  ] as const) test(`when ${what}`, async () => {
    await change(work);
    await still();
    reopen();
    await still();
  });

  test('and its choice cannot be removed or renamed while it has it', async () => {
    const before = fields();
    for (const work of [choices((all) => all.filter((item) => item !== 'client')), choices((all) => all.map((item) => item === 'client' ? 'customer' : item))]) {
      expect(await outcome(() => change(work))).toBe('organization_choice');
      expect(fields()).toEqual(before);
    }
    await call('PUT', `${PATH}/${client}`, { relationship: 'partner' });
    expect(await outcome(() => change(choices((all) => all.filter((item) => item !== 'client'))))).toBe('worked');
    // Chosen again on the page, the choice comes back.
    await call('PUT', `${PATH}/${client}`, { relationship: 'client' });
    await still();
    expect(fields().find(({ key }) => key === 'relationship')!.options).toEqual(['member', 'partner', 'supplier', 'other', 'client']);
  });

  test('what the person wrote into the field comes back with it, and never means belonging', async () => {
    await change(choices((all) => [...all, 'investor']));
    app.store.updateRecord(client, { ...get(client), relationship: 'investor' });
    await change((all) => all.filter(({ key }) => key !== 'relationship'));
    expect(await relations()).toEqual([['Fernlight Studio', 'member'], ['Harbor Trams', 'other']]);
    reopen();
    expect(await relations()).toEqual([['Fernlight Studio', 'member'], ['Harbor Trams', 'other']]);
    expect(get(client).relationship).toBe('investor');
    expect(await outcome(() => call('PUT', `${PATH}/${client}`, { my_role: 'Consultant' }))).toBe('worked');
  });

  test('turning into a client in a dataset that lost the field and has no room for it is refused, not forgotten', async () => {
    await change((all) => [...all.filter(({ key }) => key !== 'relationship'), ...Array.from({ length: 31 - all.length }, (_, n) => text(`own_${n}`, `Own ${n}`))]);
    expect(await outcome(() => call('PUT', `${PATH}/${client}`, { relationship: 'member' }))).toBe('organization_fields');
    await still();
  });
});

describe('what the person wrote in a field of their own before', () => {
  for (const [key, value] of [['relationship', 'My employer'], ['relationship', 'client'], ['relationship', 'member'], ['parent', 'My uncle'], ['parent', 'default-notes']] as const) test(`${key} "${value}" stays theirs once that field is gone`, async () => {
    dataset(text(key, 'Mine'));
    const id = add({ name: 'Fernlight Studio', status: 'active', my_role: 'Designer', [key]: value });
    await call('PUT', `${PATH}/chosen`, { primary: id });
    app.store.updateFields(DATASET, fields().filter((field) => field.key !== key));
    const context = app.mind.profiles.context();
    reopen();
    expect(await list()).toMatchObject({ primary: id, organizations: [{ relationship: 'member', parent: null }] });
    expect(app.mind.profiles.context()).toBe(context);
    expect(get(id)).toMatchObject({ [`${key}_2`]: value });
    expect(get(id)[key]).toBeUndefined();
    for (const work of [() => call('PUT', `${PATH}/${id}`, { my_role: 'Lead' }), () => call('PUT', `/api/records/${id}`, { changes: { focus: 'Lamps' }, base: { focus: null } })]) expect(await outcome(work)).toBe('worked');
    expect(get(id)).toMatchObject({ [`${key}_2`]: value, my_role: 'Lead', focus: 'Lamps' });
    // Older versions still have it in its old place, and so does a deleted record that comes back.
    const versions = () => call<{ versions: { id: number; data: Record<string, unknown>; deleted: boolean }[] }>('GET', `/api/records/${id}/history`);
    const first = (await versions()).versions.findLast((version) => version.data[key] === value)!;
    await call('POST', `/api/records/${id}/history/restore`, { id: first.id });
    expect(await list()).toMatchObject({ primary: id, organizations: [{ relationship: 'member', parent: null }] });
    expect(get(id)).toMatchObject({ [`${key}_2`]: value });
    expect(await outcome(() => call('PUT', `${PATH}/${id}`, { my_role: 'Lead' }))).toBe('worked');
  });

  test('is kept apart when they remove the field to use Lumen\'s', async () => {
    dataset(text('relationship', 'Relationship'));
    const id = add({ name: 'Fernlight Studio', status: 'active', relationship: 'My employer' });
    await call('PUT', `${PATH}/chosen`, { primary: id });
    reopen();
    expect(await outcome(() => call('POST', PATH, { name: 'Harbor Trams', relationship: 'client' }))).toBe('organization_taken');
    await change((all) => all.filter(({ key }) => key !== 'relationship'));
    await call('POST', PATH, { name: 'Harbor Trams', relationship: 'client' });
    expect(await relations()).toEqual([['Fernlight Studio', 'member'], ['Harbor Trams', 'client']]);
    expect((await list()).primary).toBe(id);
    expect(get(id).relationship_2).toBe('My employer');
  });

  test('takes a key that nothing has, also no older version', async () => {
    dataset(text('relationship', 'Mine'), text('relationship_2', 'Second'));
    const id = add({ name: 'Fernlight Studio', relationship: 'My employer', relationship_2: 'My landlord' });
    app.store.updateFields(DATASET, old);
    app.store.db.query("UPDATE records SET data = json_remove(data, '$.relationship_2') WHERE id = ?").run(id);
    reopen();
    expect(get(id)).toMatchObject({ relationship_3: 'My employer' });
  });
});

type Versions = { versions: { id: number; data: Record<string, unknown>; deleted: boolean }[] };
const versionWith = async (id: string, key: string, value: string) => (await call<Versions>('GET', `/api/records/${id}/history`)).versions.findLast((version) => version.data[key] === value)!.id;
const goBack = async (id: string, key: string, value: string) => call('POST', `/api/records/${id}/history/restore`, { id: await versionWith(id, key, value) });
const deleteAndUndo = async (id: string) => {
  const history = new HistoryStore(app.store);
  history.undoDelete(history.deleteWithUndo([id]).undo);
};

describe('what comes back from an older version or from a deletion', () => {
  const PROFILES = 'mind-profile';
  const profiles = (...extra: Field[]) => {
    app.mind.profiles.save('me', { about: 'Draws lamps' });
    app.store.updateFields(PROFILES, [...app.store.getCollection(PROFILES).fields, ...extra]);
  };

  test('has the person\'s own fields of My profile, and of any other record beside it, as they were', async () => {
    await call('POST', PATH, { name: 'Fernlight Studio' });
    profiles(text('relationship', 'Relationship'), text('parent', 'Parent'));
    app.mind.profiles.save('me', { relationship: 'Married', parent: 'Two children' });
    const other = app.store.createRecords(PROFILES, [{ name: 'Second card', relationship: 'Married', parent: 'Two children' }], 'user')[0]!.id;
    for (const id of ['mind-profile-me', other]) {
      const was = get(id);
      await deleteAndUndo(id);
      expect(get(id)).toEqual(was);
      app.store.updateRecord(id, { ...was, relationship: 'Engaged', parent: null });
      await goBack(id, 'relationship', 'Married');
      expect(get(id)).toEqual(was);
      // Both still stand in a field, so the person sees them.
      expect(['relationship', 'parent'].every((key) => app.store.getCollection(PROFILES).fields.some((field) => field.key === key))).toBe(true);
    }
  });

  /** The one organization of earlier versions, with fields of the person's own, moved at the next start. */
  const moved = (row: Record<string, string>, later?: Record<string, string>) => {
    profiles(text('relationship', 'First'), text('relationship_2', 'Second'));
    app.store.importRecords(PROFILES, [{ name: 'Fernlight Studio', ...row }], [MOVED]);
    if (later) app.store.updateRecord(MOVED, { ...get(MOVED), ...later });
    reopen();
    return Object.fromEntries(fields().map(({ key, label }) => [label, key]));
  };
  const MOVED = 'mind-profile-organization';

  test('has every value of a moved organization in the field it got when it moved', async () => {
    const at = moved({ relationship: 'My employer', relationship_2: 'My landlord' });
    expect(at).toMatchObject({ 'First (3)': 'relationship_3', Second: 'relationship_2' });
    const was = get(MOVED);
    expect(was).toMatchObject({ relationship_2: 'My landlord', relationship_3: 'My employer' });
    await goBack(MOVED, 'relationship', 'My employer');
    expect(get(MOVED)).toMatchObject({ relationship_2: 'My landlord', relationship_3: 'My employer' });
    expect(get(MOVED).relationship ?? null).toBeNull();
    await deleteAndUndo(MOVED);
    expect(get(MOVED)).toMatchObject({ relationship_2: 'My landlord', relationship_3: 'My employer' });
    expect(await relations()).toEqual([['Fernlight Studio', 'member']]);
  });

  test('does not mix the values when one of the fields was filled in later', async () => {
    moved({ relationship: 'My employer' }, { relationship_2: 'My landlord' });
    await goBack(MOVED, 'relationship', 'My employer');
    // The first version had nothing in the second field.
    expect([get(MOVED).relationship_2 ?? null, get(MOVED).relationship_3]).toEqual([null, 'My employer']);
    expect(await relations()).toEqual([['Fernlight Studio', 'member']]);
  });

  test('has the same places when an earlier version of Lumen moved it, which wrote no note of them', async () => {
    moved({ relationship: 'My employer', relationship_2: 'My landlord' });
    app.store.setSetting('profile.organizations.moved', null);
    const versions = () => app.store.db.query('SELECT * FROM record_versions WHERE record_id = ? ORDER BY id').all(MOVED) as { id: number; collection_id: string; data: string }[];
    const before = versions();
    // The last one of My profile, and the first one here, which still has the keys from there.
    const old = before.filter(({ data }) => JSON.parse(data).relationship === 'My employer');
    expect(new Set(old.map((version) => version.collection_id))).toEqual(new Set([PROFILES, DATASET]));
    for (const { id } of old) {
      await call('PUT', `${PATH}/${MOVED}`, { my_role: `Lead ${id}` });
      const known = versions();
      await call('POST', `/api/records/${MOVED}/history/restore`, { id });
      expect(get(MOVED)).toMatchObject({ relationship_2: 'My landlord', relationship_3: 'My employer' });
      expect(get(MOVED).relationship ?? null).toBeNull();
      expect(Object.keys(get(MOVED))).not.toContain('relationship_4');
      // Going back adds one version, as always. Those that were there stay as they were written.
      expect(versions().slice(0, -1)).toEqual(known);
    }
    expect(versions().slice(0, before.length)).toEqual(before);
    expect(app.store.getSetting('profile.organizations.moved')).toBeFalsy();
    expect(await relations()).toEqual([['Fernlight Studio', 'member']]);
  });

  test('keeps a value under a key of its own when nothing says which field it was', async () => {
    moved({ relationship: 'My employer', relationship_2: 'My landlord' });
    app.store.setSetting('profile.organizations.moved', null);
    // Nor do the versions, as in a copy of the data in which the move was not written by Lumen.
    app.store.db.query("UPDATE record_versions SET actor = 'import' WHERE record_id = ? AND actor = 'system'").run(MOVED);
    await goBack(MOVED, 'relationship', 'My employer');
    const held = Object.entries(get(MOVED)).filter(([, value]) => value === 'My employer' || value === 'My landlord').sort();
    expect(held).toEqual([['relationship_2', 'My landlord'], ['relationship_4', 'My employer']]);
    expect(fields().map((field) => field.key)).not.toContain('relationship_4');
    expect(await relations()).toEqual([['Fernlight Studio', 'member']]);
    expect(await outcome(() => call('PUT', `${PATH}/${MOVED}`, { my_role: 'Lead' }))).toBe('worked');
    expect(get(MOVED).relationship_4).toBe('My employer');
  });

  test('is a client that can be edited, also when its choice was taken out meanwhile', async () => {
    const { id } = await call<Organization>('POST', PATH, { name: 'Harbor Trams', relationship: 'client' });
    const history = new HistoryStore(app.store);
    const { undo } = history.deleteWithUndo([id]);
    const said = () => fields().find(({ key }) => key === 'relationship')!.options!;
    await change(choices((all) => all.filter((option) => option !== 'client')));
    expect(said()).not.toContain('client');
    history.undoDelete(undo);
    expect(said()).toContain('client');
    for (const work of [() => call('PUT', `${PATH}/${id}`, { my_role: 'Adviser' }), () => call('PUT', `/api/records/${id}`, { changes: { focus: 'Tracks' }, base: { focus: null } })]) expect(await outcome(work)).toBe('worked');
    expect(await relations()).toEqual([['Harbor Trams', 'client']]);
  });

  const said = () => fields().find(({ key }) => key === 'relationship')!.options!;
  const editable = async (id: string) => {
    for (const work of [() => call('PUT', `${PATH}/${id}`, { my_role: 'Adviser' }), () => call('PUT', `/api/records/${id}`, { changes: { focus: 'Tracks' }, base: { focus: null } })]) expect(await outcome(work)).toBe('worked');
  };
  const without = () => call('PATCH', `/api/collections/${DATASET}`, { fields: fields().filter(({ key }) => key !== 'relationship') });
  test.each([['an older version', async (id: string) => {
    const lumens = fields();
    await change((all) => all.map((field) => field.key === 'relationship' ? text('relationship', 'Relationship') : field));
    app.store.updateRecord(id, { ...get(id), relationship: 'Sponsor zebrafinch' });
    app.store.updateRecord(id, { ...get(id), relationship: 'client' });
    await change(() => lumens);
    await goBack(id, 'relationship', 'Sponsor zebrafinch');
  }], ['the field that was taken out', async (id: string) => {
    await change((all) => all.map((field) => field.key === 'relationship' ? text('relationship', 'Relationship') : field));
    app.store.updateRecord(id, { ...get(id), relationship: 'Sponsor zebrafinch' });
    await without();
    reopen();
  }]])('never makes a choice of a text, so none is left after a deletion for good: %s', async (_, comeBack) => {
    const { id } = await call<Organization>('POST', PATH, { name: 'Harbor Trams', relationship: 'client' });
    await comeBack(id);
    expect(said()).toEqual(['member', 'client', 'partner', 'supplier', 'other']);
    expect(get(id)).toMatchObject({ relationship: 'other', relationship_2: 'Sponsor zebrafinch' });
    expect(await relations()).toEqual([['Harbor Trams', 'other']]);
    await editable(id);
    expect(get(id).relationship_2).toBe('Sponsor zebrafinch');
    const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
    await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
    const tables = (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(({ name }) => name);
    expect(tables).toContain('collection_versions');
    expect(tables.filter((name) => { try { return JSON.stringify(app.db.query(`SELECT * FROM "${name}"`).all()).includes('zebrafinch'); } catch { return false; } })).toEqual([]);
  });

  test('is a client that can be edited, also when the field has no room for its choice', async () => {
    const { id } = await call<Organization>('POST', PATH, { name: 'Harbor Trams', relationship: 'client' });
    await change(choices((all) => [...all, 'investor']));
    app.store.updateRecord(id, { ...get(id), relationship: 'investor' });
    const history = new HistoryStore(app.store);
    const { undo } = history.deleteWithUndo([id]);
    await change(choices((all) => [...all.filter((option) => option !== 'investor'), ...Array.from({ length: 25 }, (_, n) => `kind ${n}`)]));
    history.undoDelete(undo);
    expect(said()).toHaveLength(30);
    expect(get(id)).toMatchObject({ relationship: 'other', relationship_2: 'investor' });
    expect(await relations()).toEqual([['Harbor Trams', 'other']]);
    await editable(id);
  });

  test('has what was written before the move under a key of its own, also when the dataset had its field already', async () => {
    dataset();
    add({ name: 'Harbor Trams' });
    // The dataset gets Lumen's field at this start, before the first version of the organization that is still to move.
    reopen();
    profiles(text('relationship', 'Relationship'));
    app.store.importRecords(PROFILES, [{ name: 'Fernlight Studio', relationship: 'My employer' }], [MOVED]);
    const { until } = JSON.parse(app.store.getSetting('profile.organizations.fields')!).relationship;
    app.store.updateRecord(MOVED, { name: 'Fernlight Studio', relationship: null });
    reopen();
    expect(app.store.getRecord(MOVED).collectionId).toBe(DATASET);
    const { versions } = new HistoryStore(app.store).list(MOVED);
    expect(Math.min(...versions.map(({ id }) => id))).toBeGreaterThan(until);
    await goBack(MOVED, 'relationship', 'My employer');
    expect(get(MOVED)).toMatchObject({ relationship_2: 'My employer' });
    expect(get(MOVED).relationship ?? null).toBeNull();
    expect(said()).toEqual(['member', 'client', 'partner', 'supplier', 'other']);
    expect(await relations()).toEqual([['Harbor Trams', 'member'], ['Fernlight Studio', 'member']]);
    await editable(MOVED);
  });

  test.each([['a choice', 'client', 'client', {}], ['no choice ever', 'Sponsor', 'other', { relationship_2: 'Sponsor' }]])('can be edited after the next start when its relationship is not among the choices: %s', async (_, value, relationship, more) => {
    const { id } = await call<Organization>('POST', PATH, { name: 'Harbor Trams', relationship: 'client' });
    // An earlier version let the person take out a choice that was used.
    app.store.updateRecord(id, { ...get(id), relationship: 'other' });
    await change(choices((all) => all.filter((option) => option !== 'client')));
    app.db.query("UPDATE records SET data = json_set(data, '$.relationship', ?) WHERE id = ?").run(value, id);
    // The other fields can be saved before that too, and the value stays as it is.
    expect(await outcome(() => call('PUT', `${PATH}/${id}`, { my_role: 'Adviser' }))).toBe('worked');
    expect(get(id)).toMatchObject({ relationship: value, my_role: 'Adviser' });
    reopen();
    expect(get(id)).toMatchObject({ relationship, my_role: 'Adviser', ...more });
    expect(said().includes('client')).toBe(value === 'client');
    expect(said()).not.toContain('Sponsor');
    expect(await relations()).toEqual([['Harbor Trams', relationship]]);
    await editable(id);
    const was = get(id);
    reopen();
    expect(get(id)).toEqual(was);
  });

  test('has a value that its field cannot take under a key of its own, for any field', async () => {
    profiles(text('status', 'Stage'));
    app.store.importRecords(PROFILES, [{ name: 'Fernlight Studio', status: 'Growing' }], [MOVED]);
    // Empty when it moves, so nothing about it is written down.
    app.store.updateRecord(MOVED, { name: 'Fernlight Studio', status: null });
    reopen();
    await goBack(MOVED, 'status', 'Growing');
    expect(get(MOVED)).toMatchObject({ status: null, status_2: 'Growing' });
    await editable(MOVED);
    expect(get(MOVED).status_2).toBe('Growing');
  });
});

describe('an organization the person belongs to can always be added', () => {
  const adds = async () => {
    for (const body of [{ name: 'Kite Trust' }, { name: 'Lamp Museum', relationship: 'member' }]) expect(await outcome(() => call('POST', PATH, body))).toBe('worked');
    const { organizations } = await list();
    expect(organizations.map(({ relationship }) => relationship)).toEqual(['member', 'member', 'member']);
    expect(await outcome(() => call('PUT', `${PATH}/${organizations[1]!.id}`, { relationship: 'member', my_role: 'Volunteer' }))).toBe('worked');
  };
  test('with a full dataset', async () => {
    dataset(...Array.from({ length: 30 - old.length }, (_, n) => text(`own_${n}`, `Own ${n}`)));
    add({ name: 'Fernlight Studio' });
    reopen();
    await adds();
  });
  test('with a field of the person\'s own', async () => {
    dataset(text('relationship', 'Relationship'));
    add({ name: 'Fernlight Studio', relationship: 'My employer' });
    reopen();
    await adds();
  });
});
