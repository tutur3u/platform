import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { AddedSince, Keep } from '../src/chat-changes/added-since';
import { LumenError } from '../src/errors';
import { asWritten } from '../src/secrets/hidden';
import { chatChangesRoutes } from '../src/server/chat-changes-routes';
import { dispatch } from '../src/server/router';
import { ApiError } from '../src/ui/api';
import { putBack } from '../src/ui/lib/put-back';
import { say } from './chat-changes-setup';
import { planChat, planReply } from './plan-card-setup';

let at: ReturnType<typeof planChat>;
let asked: { path: string; keep: boolean }[];
const real = globalThis.fetch;
beforeEach(() => {
  at = planChat();
  asked = [];
  const routes = chatChangesRoutes(at.service, at.plans, () => {});
  // What the page sends goes to the addresses of the window themselves, with the size each of them allows.
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    asked.push({ path: path.replace(/^.*\/(?=undo)/, ''), keep: String(init.body ?? '').includes('"keep"') });
    try { return Response.json(await dispatch(routes, new Request(`http://localhost${path}`, init))); } catch (error) {
      if (!(error instanceof LumenError)) throw error;
      return Response.json({ error: error.code, detail: error.detail }, { status: error.status });
    }
  }) as never;
});
afterEach(() => { globalThis.fetch = real; at.close(); });

const there = (id: string) => at.store.links.describe(id) !== null;
/** One press on Undo, on a page where the person says yes or no when asked about hidden words. */
const press = async (path: string, body?: object, yes = true) => {
  asked.length = 0;
  try { await putBack(((key: string) => key) as never, path, body, async () => yes); return { code: 'done', entries: [] as AddedSince[] }; } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return { code: error.code, entries: error.code === 'chat_change_added' ? JSON.parse(error.detail!) as AddedSince[] : [] };
  }
};
const keeping = (entries: AddedSince[]): Keep => Object.fromEntries(entries.map(({ recordId, back }) => [recordId, back]));
/** So many entries that nothing on the card has: a card with many kept ones sends as much. */
const many = (count: number): Keep => Object.fromEntries(Array.from({ length: count }, (_, index) => [`entry-${index}`.padEnd(36, '0'), ['due_date', 'details']]));

/** A saved card: a new task, and another phone for somebody whose phone held the hidden words before. */
async function plan() {
  const mai = at.contact('Mai Tran');
  asWritten(() => at.store.changeRecord(mai, { phone: '[redacted]' }, { phone: at.data(mai).phone ?? null }));
  const thread = at.chat();
  await at.talk(thread, 'Set her phone to 555 0144 and add a task: call the clinic', [{ message: 'request', agrees: false, changes: [] },
    planReply([{ do: 'edit', record: '1', field: 'Phone', value: '555 0144' }, { do: 'add', record: 'n1', field: 'Tasks', value: 'call the clinic' }])], { used: [mai] });
  const card = at.act(at.plan(thread)!, 'apply');
  expect([card.status, card.steps.length, at.data(mai).phone]).toEqual(['accepted', 2, '555 0144']);
  const task = at.store.listRecords('default-tasks').records[0]!.id;
  return { mai, thread, card, task };
}

describe('both questions before Undo', () => {
  test('a single card: what was kept is sent, and the entry stays', async () => {
    const thread = at.chat();
    await at.saved(thread, 'Add a task: call the dentist', { changes: [say('task', 'call the dentist')] });
    const item = at.items(thread)[0]!;
    const path = `/api/chat-changes/threads/${thread}/items/${item.id}/undo`;
    at.facts.add(item.open!.id, { label: 'Number', value: 'on the fridge' });
    const { code, entries } = await press(path, { updatedAt: item.updatedAt });
    expect(code).toBe('chat_change_added');
    expect((await press(path, { updatedAt: item.updatedAt, keep: { ...many(60), ...keeping(entries) } })).code).toBe('done');
    expect(at.items(thread)[0]).toMatchObject({ status: 'undone', kept: true });
    expect(there(item.open!.id)).toBe(true);
  });

  for (const [where, saved] of [['a card with several steps', false], ['the same card without its chat', true]] as const) test(`${where}: a no leaves all as it is, a yes keeps the entry and puts the words back`, async () => {
    const { mai, thread, card, task } = await plan();
    const path = saved ? `/api/chat-changes/saved/${card.id}/undo` : `/api/chat-changes/threads/${thread}/plans/${card.id}/undo`;
    const body = saved ? undefined : { updatedAt: card.updatedAt };
    at.facts.add(task, { label: 'Number', value: 'on the fridge' });
    const before = at.everything();
    expect((await press(path, body, false)).code).toBe('restore_kept');
    expect(at.everything()).toBe(before);
    const { code, entries } = await press(path, body);
    expect(code).toBe('chat_change_added');
    expect(entries.map(({ title, back }) => [title, back])).toEqual([['call the clinic', []]]);
    expect(at.everything()).toBe(before);
    const keep = { ...many(130), ...keeping(entries) };
    expect((await press(path, { ...body, keep }, false)).code).toBe('restore_kept');
    expect(at.everything()).toBe(before);
    expect((await press(path, { ...body, keep })).code).toBe('done');
    expect(asked).toEqual([{ path: 'undo', keep: true }, { path: 'undo?hidden=yes', keep: true }]);
    expect(at.data(mai).phone).toBe('[redacted]');
    expect(at.data(task)).toMatchObject({ title: 'call the clinic' });
    expect(at.facts.read(task).facts).toHaveLength(1);
  });
});
