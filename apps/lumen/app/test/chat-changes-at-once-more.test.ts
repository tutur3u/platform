import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { RawChange } from '../src/chat-changes/reader';
import { say } from './chat-changes-setup';
import { planChat, planReply } from './plan-card-setup';

let at: ReturnType<typeof planChat>;
beforeEach(() => { at = planChat(false, true); });
afterEach(() => at.close());

const PHONE = "Mai's phone is 555 0100";
const phone = say('field', 'Mai', 'Phone', '555 0100');
const setPhone = (record: string) => planReply([{ do: 'edit', record, field: 'Phone', value: '555 0100' }]);
const read = (changes: RawChange[], message = 'fact') => ({ message, agrees: false, changes });
const shape = (chat: string) => { const { items, plans } = at.service.thread(chat); return [...items.map(({ status, atOnce }) => atOnce ? `${status} at once` : status), ...plans.map(({ status }) => `plan ${status}`)]; };

describe('what the one change does not say is not lost by saving it at once', () => {
  test('a dataset or a field that is wanted as well', async () => {
    const mai = at.contact('Mai');
    const before = at.everything();
    for (const steps of [[{ do: 'new_field', dataset: 'Places', name: 'Phone', target: '', type: 'text', options: [] }], []]) {
      const chat = at.chat();
      at.setups.replies.push({ asks: true, rest: true, steps });
      await at.talk(chat, "Set Mai's phone to 555 0100", [read([phone], 'request'), setPhone(mai)], { used: [mai] });
      expect(shape(chat)).toEqual(['plan open']);
    }
    expect(at.everything()).toBe(before);
  });
  test('a time that a connection has no place for', async () => {
    const [mai, harbour, chat] = [at.contact('Mai'), at.place('Harbour'), at.chat()];
    await at.talk(chat, 'Connect Mai with Harbour since March', [read([say('link', 'Mai', '', 'Harbour')], 'request'), planReply([{ do: 'connect', record: mai, to: harbour }])], { used: [mai, harbour] });
    expect(shape(chat)).toEqual(['plan open']);
    expect(at.plan(chat)!.left).toEqual([expect.objectContaining({ reason: 'time' })]);
    expect(at.relationships.forRecord(mai)).toHaveLength(0);
  });
});

describe('a chat that is limited to its datasets', () => {
  const limited = () => at.chat({ kind: 'collections', ids: ['default-contacts'] });
  test('saves a small change to one of its own records, with Undo', async () => {
    const [mai, chat] = [at.contact('Mai'), limited()];
    await at.talk(chat, PHONE, [read([phone]), setPhone(mai)], { used: [mai] });
    expect(shape(chat)).toEqual(['accepted at once']);
    at.plans.undo(at.service.thread(chat).items[0]!.id);
    expect(at.data(mai).phone ?? null).toBeNull();
  });
  test('writes nothing to a record outside, also when linked ones may be read', async () => {
    const [mai, harbour] = [at.contact('Mai'), at.place('Harbour')];
    at.link(mai, harbour);
    const before = at.everything();
    for (const linked of [false, true]) {
      const chat = limited();
      if (linked) at.chats.update(chat, { linked: true } as never);
      await at.talk(chat, 'The city of Harbour is Hue', [read([say('field', 'Harbour', 'City', 'Hue')]), planReply([{ do: 'edit', record: harbour, field: 'City', value: 'Hue' }])], { used: [mai] });
      expect(shape(chat).filter((each) => each !== 'open')).toEqual([]);
      expect(at.everything()).toBe(before);
    }
  });
});

test('the name of a chat, which a model can have written, is in no request and gives no value', async () => {
  const [mai, chat] = [at.contact('Mai'), at.chat()];
  at.chats.update(chat, { title: 'Phone 555 0199 of Mai' });
  const before = at.requests.length;
  await at.talk(chat, 'Save the phone of Mai', [read([say('field', 'Mai', 'Phone', '555 0199')], 'request'), planReply([{ do: 'edit', record: mai, field: 'Phone', value: '555 0199' }])], { used: [mai] });
  const sent = [...at.requests.slice(before), ...at.setups.requests];
  expect(sent.length).toBeGreaterThan(1);
  expect(sent.some(({ system, prompt }) => `${system}${prompt}`.includes('555 0199'))).toBe(false);
  expect(at.data(mai).phone ?? null).toBeNull();
  expect(shape(chat).filter((each) => each !== 'plan open')).toEqual([]);
  expect((at.plan(chat)?.steps ?? []).every((step) => 'unsure' in step && Boolean(step.unsure))).toBe(true);
});
