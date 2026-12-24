import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { LumenError } from '../src/errors';
import { asWritten } from '../src/secrets/hidden';
import { chatChangesRoutes } from '../src/server/chat-changes-routes';
import { say } from './chat-changes-setup';
import { planChat, planReply } from './plan-card-setup';

const KEY = `sk${'-'}${'Zq7Xw2'.repeat(5)}`;
const code = (work: () => unknown) => { try { work(); } catch (error) { return (error as LumenError).code; } return 'saved'; };

let at: ReturnType<typeof planChat>;
beforeEach(() => { at = planChat(false, true); });
afterEach(() => at.close());

/** A message whose two readings say the same: one new value for a field of this record. */
const tell = async (record: string, name: string, field: string, value: string) => {
  const chat = at.chat();
  await at.talk(chat, `${name}'s ${field.toLowerCase()} is now ${value}`, [{ message: 'fact', agrees: false, changes: [say('field', name, field, value)] }, planReply([{ do: 'edit', record: '1', field, value }])], { used: [record] });
  return at.service.thread(chat);
};
/** The address that a button of the window calls. */
const press = (path: string, body?: unknown, query = '') => {
  const parts = path.split('/');
  for (const { method, path: pattern, handle } of chatChangesRoutes(at.service, at.plans, () => {})) {
    const names = pattern.split('/');
    if (method !== 'POST' || names.length !== parts.length || !names.every((name, index) => name.startsWith(':') || name === parts[index])) continue;
    const params = Object.fromEntries(names.flatMap((name, index) => name.startsWith(':') ? [[name.slice(1), parts[index]!]] : []));
    return handle({ params, body, query: new URLSearchParams(query) } as never);
  }
  throw new Error(`No address ${path}`);
};

describe('a small change that is saved at once', () => {
  test('waits on its card when it holds the hidden words, and keeps what stands there', async () => {
    const harbour = at.place('Harbour');
    at.store.updateRecord(harbour, { name: 'Harbour', city: KEY });
    const before = at.everything();
    const city = () => at.data(harbour).city;
    const { items, plans } = await tell(harbour, 'Harbour', 'City', '[Redacted]');
    expect(items).toMatchObject([{ status: 'open', ops: [{ fields: [{ key: 'city', after: '[Redacted]' }] }] }]);
    expect(items[0]!.atOnce).toBeUndefined();
    expect(plans).toEqual([]);
    expect([at.everything(), at.told, at.plans.saved(), city()]).toEqual([before, [], [], KEY]);
    // A press on Save gets the same answer, with its reason.
    const { threadId, id, updatedAt } = items[0]!;
    expect(code(() => press(`/api/chat-changes/threads/${threadId}/items/${id}/apply`, { updatedAt }))).toBe('text_hidden');
    expect(city()).toBe(KEY);
    // The same sentence with another word is saved at once, so nothing else held it back.
    expect((await tell(harbour, 'Harbour', 'City', '[Reserved]')).items).toMatchObject([{ status: 'accepted', atOnce: true }]);
    expect(city()).toBe('[Reserved]');
  });

  for (const [where, path, body] of [
    ['in the chat', (thread: string, id: string) => `/api/chat-changes/threads/${thread}/items/${id}/undo`, true],
    ['in the activity', (_: string, id: string) => `/api/chat-changes/saved/${id}/undo`, false],
  ] as const) test(`Undo ${where} asks before the hidden words take the place of a value`, async () => {
    const mai = at.contact('Mai');
    asWritten(() => at.store.changeRecord(mai, { phone: '[redacted]' }, { phone: at.data(mai).phone ?? null }));
    const { items: [item] } = await tell(mai, 'Mai', 'Phone', '555 0144');
    expect(item).toMatchObject({ status: 'accepted', atOnce: true });
    const undo = (query?: string) => code(() => press(path(item!.threadId, item!.id), body ? { updatedAt: item!.updatedAt } : undefined, query));
    const status = () => at.service.thread(item!.threadId).items[0]!.status;
    expect(undo()).toBe('restore_hidden');
    expect([at.data(mai).phone, status()]).toEqual(['555 0144', 'accepted']);
    expect(undo('hidden=yes')).toBe('saved');
    expect([at.data(mai).phone, status()]).toEqual(['[redacted]', 'undone']);
  });
});
