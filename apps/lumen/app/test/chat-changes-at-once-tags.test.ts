// A message with something tagged in it is saved without a press only when the tagged record is the very one that is changed.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { TagNote } from '../src/chat-tags/sent';
import type { ChatActivity } from '../src/chat/types';
import { NO_YES, planChat, planReply } from './plan-card-setup';
import { say } from './chat-changes-setup';

let at: ReturnType<typeof planChat>;
beforeEach(() => { at = planChat(false, true); });
afterEach(() => at.close());

/** One clear value for Mai, who is the first record the plan may see. */
const phone = async (activity: Partial<ChatActivity>, mai: string) => {
  const chat = at.chat();
  await at.talk(chat, "Mai's phone is 555 0100", [{ message: 'fact', agrees: false, changes: [say('field', 'Mai', 'Phone', '555 0100')] }, planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0100' }])], { used: [mai], activity });
  return at.service.thread(chat).items.map(({ status, atOnce }) => [status, Boolean(atOnce)]);
};
const page = (...ids: string[]) => ({ page: { tagged: true, asked: ids.length === 1 ? { kind: 'record', id: ids[0] } : { kind: 'selected', ids } } }) as unknown as Partial<ChatActivity>;

test('the record that is changed was tagged, once or twice, or is what the chat was opened about: it is saved', async () => {
  for (const activity of [(mai: string) => ({ tags: [{ type: 'record', id: mai }] as TagNote[] }), (mai: string) => ({ tags: [{ type: 'record', id: mai, at: [0, 3] }, { type: 'record', id: mai, part: true }] as TagNote[] }), page]) {
    const mai = at.contact('Mai');
    expect(await phone(activity(mai), mai)).toEqual([['accepted', true]]);
    expect(at.data(mai).phone).toBe('555 0100');
    at.close(); at = planChat(false, true);
  }
});

test('anything else was tagged: the card waits and nothing is written', async () => {
  const others = (mai: string, linh: string): Partial<ChatActivity>[] => [
    { tags: [{ type: 'record', id: linh }] }, { tags: [{ type: 'record', id: mai }, { type: 'record', id: linh }] },
    // Outside of the limits, a dataset, an earlier chat, and one that was deleted since.
    { tags: [{ type: 'record', id: linh, outside: { limits: 'x' } }] }, { tags: [{ type: 'record', id: mai }, { type: 'dataset', id: 'default-tasks', records: [] }] },
    { tags: [{ type: 'record', id: mai }, { type: 'chat', id: 'older' }] }, { tags: [{ type: 'record', id: mai }, { type: 'record' }] }, { tags: [{ type: 'record' }] },
    page(linh), page(mai, linh), page(),
  ];
  for (let n = 0; n < 10; n += 1) {
    const [mai, linh] = [at.contact('Mai'), at.contact('Linh')];
    expect([n, await phone(others(mai, linh)[n]!, mai)]).toEqual([n, [['open', false]]]);
    expect(at.data(mai).phone ?? null).toBeNull();
    at.close(); at = planChat(false, true);
  }
});

test('a new entry or a connection waits as soon as something is tagged', async () => {
  const [mai, linh] = [at.contact('Mai'), at.contact('Linh')];
  const tags: TagNote[] = [{ type: 'record', id: mai }];
  const chat = at.chat();
  await at.talk(chat, 'Connect Mai with Linh', [{ message: 'request', agrees: false, changes: [say('link', 'Mai', '', 'Linh')] }, planReply([{ do: 'connect', record: '1', to: '2' }])], { used: [mai, linh], activity: { tags } });
  expect(at.service.thread(chat).items).toMatchObject([{ status: 'open', ops: [{ op: 'link' }] }]);
  expect(at.relationships.forRecord(mai)).toHaveLength(0);
  const other = at.chat();
  await at.talk(other, 'Add a task: call the dentist', [{ message: 'request', agrees: false, changes: [say('task', 'call the dentist')] }, planReply([{ do: 'add', record: 'n1', field: 'Tasks', value: 'call the dentist' }])], { activity: { tags } });
  expect(at.service.thread(other).items.map(({ status }) => status)).toEqual(['open']);
  expect(at.store.links.titlesInOrder('default-tasks')).toHaveLength(0);
});
