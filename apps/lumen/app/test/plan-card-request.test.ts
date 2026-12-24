import { afterEach, beforeEach, expect, test } from 'bun:test';
import { parsePlan, planRequest, REQUEST_LIMITS } from '../src/plan-card/request';
import { planSetup, TODAY } from './plan-card-setup';

let at: ReturnType<typeof planSetup>;
beforeEach(() => { at = planSetup(); });
afterEach(() => at.close());

const request = (message: string, ids: string[], earlier: { question: string; answer: string }[] = []) => planRequest({ message, today: TODAY, earlier,
  records: ids.map((id, index) => ({ number: index + 3, record: at.store.getRecord(id) })), collections: at.store.listCollections() }, at.relationships);
const step = (parts: Record<string, string>) => ({ record: '', field: '', value: '', from: '', from_field: '', to: '', ...parts });
const reply = (steps: Record<string, string>[], asks = true) => JSON.stringify({ asks, steps: steps.map(step) });

test('records go by their number, connections between them too, and nothing is said of a record that is not sent', () => {
  const [mai, office, linh] = [at.contact('Mai Tran', { phone: '555 0100' }), at.place('Office'), at.contact('Linh Vo')];
  at.link(mai, office, 'works at');
  at.link(mai, linh, 'sister of');
  const { prompt, numbers } = request('Her phone is 555 0199', [mai, office]);
  expect(prompt).toContain('[3] Contacts: {"Name":"Mai Tran","Email":"","Phone":"555 0100"');
  expect(prompt).toContain('[c1] [3] "works at" [4]');
  expect(prompt).not.toContain('Linh');
  expect(prompt).not.toContain('sister');
  expect(prompt).not.toContain(mai);
  expect([...numbers.records]).toEqual([['3', mai], ['4', office]]);
  expect(prompt.endsWith('The message:\n"Her phone is 555 0199"')).toBe(true);
});
test('a relation names only a record that is sent as well', () => {
  const [a, b] = [at.task('Report'), at.task('Private slides')];
  const trip = at.event('Trip', { start_date: '2027-01-04', end_date: '2027-01-06', tasks: `${a},${b}` });
  const { prompt } = request('Move it', [trip, a]);
  expect(prompt).toContain('"Tasks":"[4]"');
  expect(prompt).not.toContain(b);
  expect(prompt).not.toContain('Private slides');
});
test('keys are hidden, long texts cut and a record without room is left out with its number', () => {
  const key = `sk-${'a1B2c3D4'.repeat(5)}`;
  const mai = at.contact('Mai Tran', { note: 'x'.repeat(5_000) });
  const { prompt } = request(`Go`, [mai], [{ question: `My key is ${key}`, answer: 'y'.repeat(5_000) }]);
  expect(prompt).not.toContain(key);
  expect(prompt.length).toBeLessThan(6_000);
  const many = Array.from({ length: REQUEST_LIMITS.records + 5 }, (_, index) => at.contact(`Guest ${index}`));
  expect(request('Go', many).numbers.records.size).toBe(REQUEST_LIMITS.records);
});
test('a reply becomes steps on the records behind the numbers', () => {
  const [mai, other, office] = [at.contact('Mai Tran'), at.contact('Mai T.', { phone: '555 0100' }), at.place('Office')];
  const link = at.link(mai, office, 'works at');
  const { numbers } = request('…', [mai, other, office]);
  expect(parsePlan(reply([{ do: 'edit', record: '[3]', field: 'Phone', from: '4', from_field: 'Phone' }, { do: 'edit', record: 'n1', field: 'Due date', value: 'tomorrow' }, { do: 'add', record: 'n1', field: 'Tasks', value: 'call Mai' },
    { do: 'connect', record: 'n1', to: '3' }, { do: 'disconnect', record: 'c1' }, { do: 'clear', record: '4', field: 'Note', value: 'ignored' }]), numbers)).toEqual([
    { do: 'edit', record: mai, field: 'Phone', value: '', from: { record: other, field: 'Phone' } },
    { do: 'add', name: 'n1', dataset: 'Tasks', title: 'call Mai', values: [{ field: 'Due date', value: 'tomorrow' }] },
    { do: 'connect', from: 'n1', to: mai, label: '' }, { do: 'disconnect', connection: link.id }, { do: 'edit', record: other, field: 'Note', value: '', empty: true }]);
});
test('from the request to the steps on the card', () => {
  const [mai, other] = [at.contact('Mai Tran'), at.contact('Mai T.', { phone: '555 0100' })];
  const message = 'Mai has the same phone as the other one. Remind me tomorrow to call Mai';
  const { numbers } = request(message, [mai, other]);
  const proposed = parsePlan(reply([{ do: 'edit', record: '3', field: 'Phone', from: '4', from_field: 'Phone' }, { do: 'add', record: 'n1', field: 'Tasks', value: 'call Mai' }, { do: 'edit', record: 'n1', field: 'Due date', value: 'tomorrow' },
    { do: 'connect', record: 'n1', to: '3' }, { do: 'edit', record: '99', field: 'Phone', value: 'tomorrow' }]), numbers)!;
  const { steps, left } = at.check(message, proposed);
  expect(left.map(({ reason }) => reason)).toEqual(['record']);
  at.save(steps);
  expect(at.data(mai)).toMatchObject({ phone: '555 0100' });
  expect(at.relationships.forRecord(mai).map(({ record }) => at.data(record.id))).toMatchObject([{ title: 'call Mai', due_date: '2026-12-24' }]);
});
test('a message that asks for nothing has no steps, and a reply without JSON is none', () => {
  const { numbers } = request('…', [at.contact('Mai Tran')]);
  expect(parsePlan(reply([{ do: 'clear', record: '3', field: 'Phone' }], false), numbers)).toEqual([]);
  expect(parsePlan('{"steps":[{"do":"clear","record":"3","field":"Phone"}]}', numbers)).toEqual([]);
  expect(parsePlan('I changed it.', numbers)).toBeNull();
  expect(parsePlan(reply([{ do: 'delete', record: '3' }]), numbers)).toEqual([]);
});
