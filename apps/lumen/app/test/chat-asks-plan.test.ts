// A card with questions and the plan card: whatever is chosen or written on the first, the second saves nothing and has chosen nothing.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { AskPick, AskQuestion } from '../src/chat-asks/types';
import { answerText } from '../src/chat-asks/words';
import { say } from './chat-changes-setup';
import { planChat, planReply } from './plan-card-setup';

let at: ReturnType<typeof planChat>;
beforeEach(() => { at = planChat(); });
afterEach(() => at.close());

const questions: AskQuestion[] = [
  { kind: 'single', question: 'Which task shall I add?', options: [{ label: 'Book the hotel' }, { label: 'Renew the passport' }] },
  { kind: 'yes_no', question: 'Shall I add it and set the phone of Mai Tran to 555 0100?' },
];
const question = { message: 'question', agrees: false, changes: [] };
const yes = { message: 'other', agrees: true, changes: [] };
const steps = (mai: string) => planReply([{ do: 'add', record: 'n1', field: 'Tasks', value: 'Book the hotel' }, { do: 'edit', record: mai, field: 'Phone', value: '555 0100' }]);
async function answer(picks: AskPick[], replies: (string | object)[]) {
  const mai = at.contact('Mai Tran');
  const chat = at.chat();
  await at.talk(chat, 'What is left before the trip?', [question, '{"change":false}'], { answer: 'I suggest "Book the hotel", and 555 0100 as the phone of Mai Tran [1].', used: [mai], activity: { ask: { questions, tail: 0 } } });
  const before = at.everything();
  const { asked } = await at.talk(chat, answerText({ questions }, picks, 'en'), replies, { answer: 'Noted.', used: [mai], typed: false, activity: { answers: picks } });
  expect(at.everything()).toBe(before);
  return { asked, plan: at.plan(chat), items: at.items(chat) };
}

const chosen: AskPick[] = [{ picked: [0] }, { picked: [0] }];
const offered = (mai: string) => JSON.stringify({ offered: ['Book the hotel', 'the phone of Mai Tran'], ...JSON.parse(steps(mai)) });

test('a chosen option and a yes that ask for no change make no plan', async () => {
  const { asked, plan, items } = await answer(chosen, ['{"change":false}']);
  expect(asked).toHaveLength(1);
  expect(plan).toBeUndefined();
  expect(items).toEqual([]);
});

test('a chosen option and a yes that ask for a change get the usual plan, with no step chosen and nothing saved', async () => {
  for (const replies of [['{"change":true}', steps('1')], ['{"change":true,"offer":true}', offered('1')]]) {
    const { asked, plan, items } = await answer(chosen, replies);
    expect(asked).toHaveLength(2);
    expect(plan!.status).toBe('open');
    expect(plan!.steps.length).toBeGreaterThan(0);
    expect(plan!.steps.map(({ unsure }) => unsure)).toEqual(plan!.steps.map(() => true));
    expect(items).toEqual([]);
  }
});

test('a chosen option and a yes choose no change of a dataset either', async () => {
  // The option itself names the dataset.
  at.setups.replies.push({ asks: true, rest: false, steps: [{ do: 'new_dataset', dataset: 'Book the hotel', name: 'Name', target: '', type: 'text', options: [] }] });
  const { plan } = await answer(chosen, ['{"change":false,"offer":true,"setup":true}']);
  expect(plan!.setup!.steps.map(({ unsure }) => unsure)).toEqual([true]);
});

test('words of the person on a card can lead to a plan, with no step chosen and nothing saved', async () => {
  const { asked, plan } = await answer([{ text: 'Yes, add the hotel' }, { text: 'Yes, set it' }], [yes, steps('1')]);
  expect(asked.length).toBeGreaterThan(0);
  expect(plan?.status).toBe('open');
  expect(plan!.steps.length).toBeGreaterThan(0);
  expect(plan!.steps.map(({ unsure }) => unsure)).toEqual(plan!.steps.map(() => true));
});

test('small changes at once: words on a card wait for Save, also when both readings are sure of them', async () => {
  at.close();
  at = planChat(false, true);
  const mai = at.contact('Mai');
  const own = "Mai's phone is 555 0100";
  const readings = () => [{ message: 'fact', agrees: false, changes: [say('field', 'Mai', 'Phone', '555 0100')] }, planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }])];
  const asked: AskQuestion[] = [{ kind: 'text', question: 'What is new?' }];
  // The server never counts the answer to a card as typed. If it did, the quoted question would still stop it.
  for (const typed of [false, true]) {
    const chat = at.chat();
    await at.talk(chat, answerText({ questions: asked }, [{ text: own }], 'en'), readings(), { used: [mai], typed, activity: { answers: [{ text: own }] } });
    const { items, plans } = at.service.thread(chat);
    expect([...items, ...plans].map(({ status }) => status)).toEqual(['open']);
    expect(at.data(mai).phone ?? null).toBeNull();
  }
  // Control: the same words as a message of their own are saved at once.
  const chat = at.chat();
  await at.talk(chat, own, readings(), { used: [mai] });
  expect(at.service.thread(chat).items).toMatchObject([{ status: 'accepted', atOnce: true }]);
  expect(at.data(mai).phone).toBe('555 0100');
});
