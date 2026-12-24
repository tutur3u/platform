import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { type ActionCall, applyAction, previewAction, undoActions } from '../src/actions';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import type { Field, RecordValue } from '../src/domain/fields';
import { LumenError } from '../src/errors';

let at: { store: Store; relationships: RelationshipStore };
beforeEach(() => { const store = new Store(openDatabase(':memory:')); at = { store, relationships: new RelationshipStore(store.db, store.links) }; });
afterEach(() => at.store.db.close());
const codeOf = (work: () => unknown) => { try { work(); return 'fine'; } catch (error) { if (error instanceof LumenError) return error.code; throw error; } };
const doIt = (call: ActionCall) => applyAction(at, call, previewAction(at, call).seen);
const undo = (receipt: ReturnType<typeof doIt>) => at.store.db.transaction(() => undoActions(at, [receipt]))();
/** A dataset with one more field, and one entry for each value of it. */
function dataset(field: Omit<Field, 'key' | 'label'>, values: RecordValue[]) {
  const id = at.store.createCollection({ name: 'Boats', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'it', label: 'It', ...field }] }).id;
  const ids = values.map((it, index) => at.store.createRecords(id, [{ name: `Boat ${index + 1}`, it }])[0]!.id);
  const all = () => ids.map((each) => at.store.getRecord(each).data.it);
  const to = (kind: Omit<Field, 'key' | 'label'>): ActionCall => ({ name: 'field.type', input: { collectionId: id, key: 'it', ...kind } });
  /** What stands there after the change, how many were lost, and whether Undo brought everything back. */
  const turn = (kind: Omit<Field, 'key' | 'label'>) => {
    const before = [all(), at.store.getCollection(id).fields];
    const { look } = previewAction(at, to(kind)) as { look: { lost: number; total: number } };
    const receipt = doIt(to(kind));
    const after = all();
    undo(receipt);
    expect([all(), at.store.getCollection(id).fields]).toEqual(before as never);
    return { after, lost: look.lost };
  };
  return { id, ids, all, to, turn };
}

describe('another type for a field', () => {
  test('keeps what fits, empties and counts the rest, and Undo brings all of it back', () => {
    const { to, all, id, ids } = dataset({ type: 'text' }, ['12', 'about 12', null, '7.5', '0901 234', '-3']);
    const { look, asks } = previewAction(at, to({ type: 'number' }));
    expect(look).toMatchObject({ total: 5, lost: 2, examples: [{ id: ids[1], title: 'Boat 2', value: 'about 12' }, { id: ids[4], title: 'Boat 5', value: '0901 234' }] });
    expect(asks).toEqual(['loses']);
    const receipt = doIt(to({ type: 'number' }));
    expect(all()).toEqual([12, null, null, 7.5, null, -3]);
    expect(JSON.stringify(receipt)).not.toMatch(/about|0901|Boat/);
    // An emptied entry can be saved, and one that is new since is read the other way round.
    at.store.updateRecord(ids[1]!, { name: 'Renamed', it: null });
    const [later] = at.store.createRecords(id, [{ name: 'Later', it: 40 }]);
    undo(receipt);
    expect(all()).toEqual(['12', 'about 12', null, '7.5', '0901 234', '-3']);
    expect([at.store.getRecord(ids[1]!).data.name, at.store.getRecord(later!.id).data.it]).toEqual(['Renamed', '40']);
  });
  test('reads a figure as the others in the field are written, and none that can mean two things', () => {
    expect(dataset({ type: 'text' }, ['1.500', '2.000.000']).turn({ type: 'number' })).toEqual({ after: [1500, 2_000_000], lost: 0 });
    expect(dataset({ type: 'text' }, ['1.500', '12.25']).turn({ type: 'number' })).toEqual({ after: [1.5, 12.25], lost: 0 });
    expect(dataset({ type: 'text' }, ['1.500', '12']).turn({ type: 'number' })).toEqual({ after: [null, 12], lost: 1 });
  });
  test('reads a day only when it is one for certain', () => {
    expect(dataset({ type: 'text' }, ['4/5/2026', '20/5/2026', '2026-02-30', 'tomorrow', '3 May']).turn({ type: 'date' })).toEqual({ after: ['2026-05-04', '2026-05-20', null, null, null], lost: 3 });
    expect(dataset({ type: 'text' }, ['4/5/2026', '5/20/2026', 'May 3, 2026']).turn({ type: 'date' })).toEqual({ after: ['2026-04-05', '2026-05-20', '2026-05-03'], lost: 0 });
    expect(dataset({ type: 'text' }, ['4/5/2026', 'ngày 3 tháng 5 năm 2026']).turn({ type: 'date' })).toEqual({ after: [null, '2026-05-03'], lost: 1 });
  });
  test('works between yes or no, choices, links and text', () => {
    expect(dataset({ type: 'text' }, ['yes', 'không', 'maybe']).turn({ type: 'boolean' })).toEqual({ after: [true, false, null], lost: 1 });
    expect(dataset({ type: 'boolean' }, [true, false]).turn({ type: 'text' })).toEqual({ after: ['yes', null], lost: 0 });
    expect(dataset({ type: 'text' }, ['open', 'CLOSED', 'lost']).turn({ type: 'choice', options: ['Open', 'Closed'] })).toEqual({ after: ['Open', 'Closed', null], lost: 1 });
    const [mai, linh] = ['Mai Tran', 'Linh Vo'].map((name) => at.store.createRecords('default-contacts', [{ name }])[0]!.id);
    expect(dataset({ type: 'text' }, ['mai tran', 'Mai Tran, Linh Vo', 'Ola']).turn({ type: 'relation', target: 'default-contacts' })).toEqual({ after: [mai!, `${mai},${linh}`, null], lost: 1 });
    expect(dataset({ type: 'relation', target: 'default-contacts' }, [`${mai},${linh}`]).turn({ type: 'text' })).toEqual({ after: ['Mai Tran, Linh Vo'], lost: 0 });
    expect(dataset({ type: 'number' }, [12]).turn({ type: 'date' })).toEqual({ after: [null], lost: 1 });
  });
  test('writes nothing when a value is another one than on screen', () => {
    const { to, ids, all } = dataset({ type: 'text' }, ['12', '13']);
    const { seen } = previewAction(at, to({ type: 'number' }));
    at.store.updateRecord(ids[1]!, { name: 'Boat 2', it: 'thirteen' });
    expect(codeOf(() => applyAction(at, to({ type: 'number' }), seen))).toBe('action_changed');
    expect(all()).toEqual(['12', 'thirteen']);
  });
  test('a value that fitted its old type no more comes back as it was', () => {
    const [hand, dates] = [(id: string, kind: Omit<Field, 'key' | 'label'>) => at.store.updateFields(id, at.store.getCollection(id).fields.map((each) => each.key === 'it' ? { key: 'it', label: 'It', ...kind } : each)), dataset({ type: 'text' }, ['soon', '2026-05-03'])];
    hand(dates.id, { type: 'date' });
    const before = dates.all();
    const receipt = doIt(dates.to({ type: 'text' }));
    // Another field of the entry was changed since, so its newest version is a later one.
    at.store.changeRecord(dates.ids[0]!, { name: 'Renamed' }, { name: 'Boat 1' });
    undo(receipt);
    expect([dates.all(), at.store.getCollection(dates.id).fields[1]!.type]).toEqual([before, 'date']);
    for (const [kind, values] of [[{ type: 'choice', options: ['Open'] }, ['Open', 'Lost']], [{ type: 'number' }, ['about 5', null]]] as const) {
      const own = dataset({ type: 'text' }, [...values]);
      hand(own.id, { ...kind, ...('options' in kind && { options: [...kind.options] }) } as Omit<Field, 'key' | 'label'>);
      expect(own.turn({ type: 'text' })).toEqual({ after: [...values], lost: 0 });
    }
  });
  test('words in a field for yes or no stay those words', () => {
    const own = dataset({ type: 'text' }, ['maybe', 'no idea']);
    at.store.updateFields(own.id, at.store.getCollection(own.id).fields.map((each) => each.key === 'it' ? { ...each, type: 'boolean' as const } : each));
    expect(own.turn({ type: 'text' })).toEqual({ after: ['maybe', 'no idea'], lost: 0 });
  });
  test('an emptied value comes back after another field of its entry was saved, for every type', () => {
    const kinds: Omit<Field, 'key' | 'label'>[] = [{ type: 'boolean' }, { type: 'number' }, { type: 'date' }, { type: 'choice', options: ['Open'] }, { type: 'relation', target: 'default-contacts' }];
    for (const kind of kinds) {
      const { to, ids, all } = dataset({ type: 'text' }, ['needs new paint', 'ask the owner', null, 'no', 'yes']);
      const before = all();
      const receipt = doIt(to(kind));
      at.store.updateRecord(ids[0]!, { ...at.store.getRecord(ids[0]!).data, name: 'Whole entry' });
      for (const [index, id] of ids.entries()) if (index) at.store.changeRecord(id, { name: 'One field' }, { name: `Boat ${index + 1}` });
      undo(receipt);
      expect([kind.type, all()]).toEqual([kind.type, before]);
      expect(at.store.getRecord(ids[0]!).data.name).toBe('Whole entry');
    }
    const box = dataset({ type: 'boolean' }, [true, false]);
    const receipt = doIt(box.to({ type: 'text' }));
    at.store.updateRecord(box.ids[1]!, { ...at.store.getRecord(box.ids[1]!).data, name: 'Renamed' });
    undo(receipt);
    expect(box.all()).toEqual([true, false]);
  });
  test('an answer given since is kept when the type goes back', () => {
    const { to, ids, all } = dataset({ type: 'text' }, ['needs new paint', 'yes']);
    const receipt = doIt(to({ type: 'boolean' }));
    at.store.updateRecord(ids[0]!, { name: 'Boat 1', it: true });
    at.store.updateRecord(ids[1]!, { name: 'Boat 2', it: false });
    undo(receipt);
    expect(all()).toEqual(['yes', null]);
  });
  test('Undo says so when the versions it needs were cleaned up and the emptied entry was saved since', () => {
    const { to, ids, all } = dataset({ type: 'text' }, ['about 12']);
    const receipt = doIt(to({ type: 'number' }));
    at.store.updateRecord(ids[0]!, { name: 'Renamed', it: null });
    at.store.db.query('DELETE FROM record_versions WHERE id NOT IN (SELECT max(id) FROM record_versions GROUP BY record_id)').run();
    expect(codeOf(() => undo(receipt))).toBe('plan_history_gone');
    expect(all()).toEqual([null]);
  });
  test('Undo is refused as a whole when a new value has no place in the old type', () => {
    const { to, id, ids } = dataset({ type: 'number' }, [12]);
    const receipt = doIt(to({ type: 'text' }));
    at.store.updateRecord(ids[0]!, { name: 'Boat 1', it: 'a dozen' });
    expect(codeOf(() => undo(receipt))).toBe('action_changed');
    expect([at.store.getRecord(ids[0]!).data.it, at.store.getCollection(id).fields[1]!.type]).toEqual(['a dozen', 'text']);
  });
  test('the name of an entry is never emptied', () => {
    const { id } = dataset({ type: 'text' }, ['12']);
    for (const kind of [{ type: 'number' }, { type: 'boolean' }, { type: 'relation', target: 'default-contacts' }] as const) expect(codeOf(() => previewAction(at, { name: 'field.type', input: { collectionId: id, key: 'name', ...kind } }))).toBe('invalid_fields');
  });
  test('a fact goes with its value, and one whose value is emptied stays as it was said', () => {
    const { to, ids } = dataset({ type: 'text' }, ['1,5', 'about 12']);
    const add = at.store.db.query("INSERT INTO facts (id, record_id, field, label, value, learned_at, state, actor, updated_at) VALUES (?, ?, 'it', 'It', ?, 1, 'current', 'user', 1)");
    add.run('one', ids[0]!, '1,5');
    add.run('two', ids[1]!, 'about 12');
    const facts = () => at.store.db.query('SELECT id, field, value, state FROM facts ORDER BY id').values();
    const before = facts();
    const receipt = doIt(to({ type: 'number' }));
    expect(facts()).toEqual([['one', 'it', '1.5', 'current'], ['two', null, 'about 12', 'current']]);
    undo(receipt);
    expect(facts()).toEqual(before);
  });
});

test('choices that go away empty the entries that have them, and Undo brings both back', () => {
  const { id, all } = dataset({ type: 'choice', options: ['Open', 'Closed', 'Lost'] }, ['Open', 'Lost', 'Closed']);
  const call = (options: string[]): ActionCall => ({ name: 'choice.remove', input: { collectionId: id, key: 'it', options } });
  expect(previewAction(at, call(['lost']))).toMatchObject({ look: { total: 3, lost: 1, examples: [{ title: 'Boat 2', value: 'Lost' }] }, asks: ['loses'] });
  const receipt = doIt(call(['lost']));
  expect([all(), at.store.getCollection(id).fields[1]!.options]).toEqual([['Open', null, 'Closed'], ['Open', 'Closed']]);
  undo(receipt);
  expect([all(), at.store.getCollection(id).fields[1]!.options]).toEqual([['Open', 'Lost', 'Closed'], ['Open', 'Closed', 'Lost']]);
  expect(codeOf(() => previewAction(at, call(['Open', 'Closed', 'Lost'])))).toBe('invalid_fields');
});
