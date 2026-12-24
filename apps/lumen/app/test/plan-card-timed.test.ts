import { afterEach, beforeEach, expect, test } from 'bun:test';
import { planChat, planReply } from './plan-card-setup';

let at: ReturnType<typeof planChat>;
beforeEach(() => { at = planChat(); });
afterEach(() => at.close());
const request = { message: 'request', agrees: false, changes: [] };
const connect = (value: string, to = '2') => ({ do: 'connect', record: '1', value, to });
async function left(message: string, steps: Record<string, string>[], place = 'Harbour') {
  const [mai, harbour, chat] = [at.contact('Mai Tran'), at.place(place), at.chat()];
  // The numbers of a request depend on what the message names, so the two records go by their own ids here.
  const own = (each: string | undefined) => each === '1' ? mai : each === '2' ? harbour : each ?? '';
  await at.talk(chat, message, [request, planReply(steps.map((each) => ({ ...each, record: own(each.record), to: own(each.to) })))], { used: [mai, harbour] });
  const plan = at.plan(chat);
  expect(plan?.steps.some((step) => step.do === 'connect')).toBe(true);
  return plan!.left.map(({ reason, recordId }) => [reason, recordId === mai]);
}
const TIME = [['time', true]];

test('a time that is said for a connection gets a line on the card, and the connection stays', async () => {
  for (const [message, label] of [['Mai works at Harbour since March', 'works at'], ['Mai has worked at Harbour since 2019, please save that', ''], ['Mai is the owner of Harbour from 3 May 2026', 'owner of'], ['Mai làm việc tại Harbour từ tháng 3', 'làm việc tại'], ['Mai thuê Harbour từ 3/2024', 'thuê']] as const)
    expect<unknown>([message, await left(message, [connect(label)])]).toEqual([message, TIME]);
});
test('no line without a time, for a year in a title, for "may", or for a day that another step keeps', async () => {
  expect(await left('Connect Mai with Harbour, she may need it', [connect('')])).toEqual([]);
  expect(await left('Mai works at Harbour', [connect('works at')])).toEqual([]);
  expect(await left('Connect Mai with harbour plan 2024', [connect('')], 'Harbour plan 2024')).toEqual([]);
  const add: Record<string, string>[] = [{ do: 'add', record: 'n1', field: 'Tasks', value: 'Call Harbour' }, { do: 'edit', record: 'n1', field: 'Due date', value: '3 May 2027' }, connect('', 'n1')];
  expect(await left('Add the task Call Harbour for 3 May 2027 and connect Mai with it', add)).toEqual([]);
});
