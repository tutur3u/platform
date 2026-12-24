import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { Proposed } from '../src/plan-card/types';
import { PlanChanged } from '../src/plan-card/write';
import { edit, planSetup } from './plan-card-setup';

let at: ReturnType<typeof planSetup>;
beforeEach(() => { at = planSetup(); });
afterEach(() => at.close());

/** Every kind of step in one plan. */
function mixed() {
  const [mai, other, office] = [at.contact('Mai Tran'), at.contact('Mai T.', { phone: '555 0100' }), at.place('Office')];
  const report = at.task('Report', { due_date: '2026-12-28', repeat: 'weekly' });
  const old = at.link(mai, office, 'works at');
  const proposed: Proposed[] = [
    edit(mai, 'phone', '', { record: other, field: 'phone' }), edit(mai, 'email', 'mai@example.com'), edit(report, 'done', 'yes'),
    { do: 'add', name: 'a', dataset: 'Tasks', title: 'call Mai', values: [] }, { do: 'connect', from: 'a', to: mai, label: '' },
    { do: 'connect', from: mai, to: office, label: 'visits' }, { do: 'disconnect', connection: old.id }];
  const { steps, left } = at.check('Use the other phone, her email is mai@example.com, the report is ready, add a task to call Mai, and Mai only visits the office now', proposed);
  expect(left).toEqual([]);
  return { mai, other, office, report, old, steps };
}
const records = () => at.store.db.query('SELECT id, data, deleted FROM records ORDER BY rowid').all();
const links = () => at.store.db.query("SELECT id, source_id, target_id, label FROM record_relationships WHERE status = 'active' ORDER BY rowid").all();

describe('Save', () => {
  test('writes every step, one version for each record, and says it came from a chat', () => {
    const { mai, office, report, old, steps } = mixed();
    const made = at.save(steps);
    expect(at.data(mai)).toMatchObject({ phone: '555 0100', email: 'mai@example.com' });
    expect(at.versions(mai)).toHaveLength(2);
    expect(at.versions(mai)[0]).toMatchObject({ kind: 'chat' });
    expect(at.data(report)).toMatchObject({ done: false, due_date: '2027-01-04' });
    const added = made.made.find((op) => op.op === 'create')!;
    expect(added.op === 'create' && at.data(added.recordId)).toMatchObject({ title: 'call Mai' });
    expect(at.relationships.find(old.id)?.status).toBe('removed');
    expect(at.relationships.forRecord(mai).map(({ label, record }) => [label, record.title]).toSorted()).toEqual([['', 'call Mai'], ['visits', 'Office']]);
    expect(at.relationships.linked(mai, office)).toBe(true);
  });
  test('writes only the chosen steps', () => {
    const { mai, steps } = mixed();
    at.save(steps, [steps.find((step) => step.do === 'edit' && step.field === 'email')!.id]);
    expect(at.data(mai)).toMatchObject({ phone: null, email: 'mai@example.com' });
    expect(links()).toHaveLength(1);
  });
  test('writes nothing at all when one value or connection is another one now', () => {
    const { mai, old, steps } = mixed();
    at.store.updateRecord(mai, { ...at.data(mai), email: 'new@example.com' });
    let before = at.everything();
    expect(() => at.save(steps)).toThrow(expect.objectContaining({ code: 'record_changed' }));
    expect(at.everything()).toBe(before);
    at.store.updateRecord(mai, { ...at.data(mai), email: null });
    at.relationships.relabel(old.id, 'left');
    before = at.everything();
    expect(() => at.save(steps)).toThrow();
    expect(at.everything()).toBe(before);
  });
});

describe('Undo', () => {
  test('puts all of it back', () => {
    const { steps } = mixed();
    const [before, connected] = [records(), links()];
    const made = at.save(steps);
    expect(records()).not.toEqual(before);
    at.undo(made);
    const [created] = made.made.flatMap((op) => op.op === 'create' ? [op.recordId] : []);
    expect(records().filter((row) => (row as { id: string }).id !== created)).toEqual(before);
    expect(at.store.links.describe(created!)).toBeNull();
    expect(links()).toEqual(connected);
  });
  test('is refused as a whole and names the record that was changed since', () => {
    const { mai, steps } = mixed();
    const made = at.save(steps);
    at.store.updateRecord(mai, { ...at.data(mai), phone: '555 0177' });
    const before = at.everything();
    let error: unknown;
    try { at.undo(made); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(PlanChanged);
    expect(error).toMatchObject({ code: 'chat_change_changed', recordId: mai });
    expect(at.everything()).toBe(before);
  });
  test('keeps an edit of another field', () => {
    const { mai, steps } = mixed();
    const made = at.save(steps);
    at.store.updateRecord(mai, { ...at.data(mai), note: 'Likes tea' });
    at.undo(made);
    expect(at.data(mai)).toMatchObject({ phone: null, email: null, note: 'Likes tea' });
  });
  test('is refused when the ended connection was brought back by somebody', () => {
    const { old, steps } = mixed();
    const made = at.save(steps);
    at.relationships.restore(old.id);
    const before = at.everything();
    expect(() => at.undo(made)).toThrow(expect.objectContaining({ code: 'chat_change_changed' }));
    expect(at.everything()).toBe(before);
  });
});
