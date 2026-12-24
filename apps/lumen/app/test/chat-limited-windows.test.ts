// The page that asked in a limited chat can be left, and the answer be watched from another one. What a page shows then, and
// what is stored, is what was really sent, whatever was chosen in a second window meanwhile.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatDetail, ChatStreamEvent } from '../src/chat/types';
import { chatQuery } from '../src/ui/chat-api';
import { heldSession } from '../src/ui/components/conversation-session';
import { releaseChat } from '../src/ui/lib/chat-kept';
import { findAnswers } from '../src/ui/running-answers';
import { cleanUp, LEFT, OUTSIDE } from './fixtures/limited-chat';
import { ASKED, until, waitingRoom } from './fixtures/waiting-room';

type Told = ChatStreamEvent | { type: 'error'; code: string };
const realFetch = globalThis.fetch;
let own: ReturnType<typeof waitingRoom>;
let client: QueryClient;
/** What the page that was loaded again asks Lumen for. */
let asked: string[];
const used: string[] = [];

beforeEach(() => {
  own = waitingRoom();
  client = new QueryClient();
  asked = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    asked.push(`${init?.method ?? 'GET'} ${String(input)}`);
    try {
      const answer = await own.call(init?.method ?? 'GET', String(input), init?.body ? JSON.parse(String(init.body)) : undefined);
      return answer instanceof Response ? answer : Response.json(answer);
    } catch (error) { return Response.json({ error: (error as { code?: string }).code ?? 'internal_error' }, { status: 409 }); }
  }) as unknown as typeof fetch;
});
afterEach(() => {
  for (const id of used.splice(0)) { heldSession(id)?.drop(); releaseChat(id); }
  client.clear();
  cleanUp();
  globalThis.fetch = realFetch;
});

/** A chat about the plans. The page has it as it was when the question was sent. */
const start = (linked: boolean) => {
  const chat = own.open(own.limited);
  used.push(chat);
  if (linked) own.include(chat);
  client.setQueryData(chatQuery(chat).queryKey, own.chats.detail(chat));
  return chat;
};
/** The page is loaded again: it looks for answers that are being written, and joins. */
const reload = async (chat: string) => {
  // It joins every answer that is being written, also those of the chats that hold the places.
  used.push(...own.runs.list().map((run) => run.chat));
  await findAnswers(client, { words: (key) => key, error: String, open: () => {} });
  await until(() => asked.some((path) => path.startsWith(`GET /api/chat/${chat}/answer`)));
  return heldSession(chat)!;
};
const cached = (chat: string) => client.getQueryData<ChatDetail>(chatQuery(chat).queryKey)!;
/** A second window with the same chat, by all it is told. */
const watch = async (chat: string) => {
  const told: Told[] = [];
  const response = await own.call('GET', `/api/chat/${chat}/answer`, undefined) as Response;
  const ended = response.text().then((text) => { told.push(...text.trim().split('\n').map((line) => JSON.parse(line) as Told)); });
  return { told, ended };
};
const finish = async (chat: string, mine: () => { end: () => void }[]) => { for (let done = 0; own.runs.active(chat); await Bun.sleep(2)) if (mine().length > done) mine()[done++]!.end(); };
/** Both windows show what is stored, also about the choice. */
const shown = async (chat: string, session: NonNullable<ReturnType<typeof heldSession>>, other: Awaited<ReturnType<typeof watch>>) => {
  await other.ended;
  await until(() => !session.busy);
  const last = other.told.at(-1) as Extract<ChatStreamEvent, { type: 'done' }>;
  expect(last.type).toBe('done');
  const { turns, thread } = JSON.parse(JSON.stringify(own.chats.detail(chat))) as ChatDetail;
  for (const detail of [last.detail, cached(chat)]) expect({ turns: detail.turns, thread: detail.thread }).toEqual({ turns, thread });
  // Neither of them asked anything.
  expect(asked.filter((path) => path.endsWith('/send'))).toEqual([]);
  return { turn: turns.at(-1)!, thread };
};

test.each([['included', false, [true]], ['left out', true, [false]], ['left out and included again', true, [false, true]], ['not touched', true, []]] as const)('a question left while it waits shows what was sent, on the page that comes back and in a second window: linked records %s meanwhile', async (_name, before, meanwhile) => {
  const chat = start(before);
  let session!: Awaited<ReturnType<typeof reload>>;
  let other!: Awaited<ReturnType<typeof watch>>;
  const { mine } = await own.wait(chat, async () => {
    session = await reload(chat);
    await until(() => session.read().waiting === true);
    other = await watch(chat);
    for (const linked of meanwhile) await own.choose(chat, linked);
  }, { leaves: true });
  await finish(chat, mine);
  const { turn, thread } = await shown(chat, session, other);
  expect(mine()).toHaveLength(1);
  expect(mine()[0]!.sent).toContain('river evening');
  const { within } = own.chats.turns(chat)[0]!.activity!.given!;
  if (meanwhile.length) {
    expect(mine()[0]!.sent).not.toMatch(OUTSIDE);
    expect(JSON.stringify(other.told.slice(0, -1))).not.toMatch(OUTSIDE);
    expect(turn.activity!.elsewhere).toEqual(LEFT(own));
    expect(within).toEqual([own.plans]);
  } else {
    expect(mine()[0]!.sent).toContain('Maple Oduya');
    expect(turn.activity!.elsewhere).toBeUndefined();
    expect(within).toBeUndefined();
  }
  expect(other.told[0]).toMatchObject({ type: 'joined', waiting: true });
  // The choice itself is the newest one, for the next question.
  expect(thread.linked).toBe(meanwhile.at(-1) ?? before);
});

test('linked records left out in a second window after they were sent: the answer says so, and the next one tells both windows that it did not go along', async () => {
  const chat = start(true);
  await own.send(chat, ASKED, 'here', { leaves: true });
  await until(() => own.requests.length === 1);
  let session = await reload(chat);
  let other = await watch(chat);
  await own.choose(chat, false);
  expect(own.requests[0]!.sent).toContain('Maple Oduya');
  own.requests[0]!.end('Maple Oduya makes it.');
  const first = await shown(chat, session, other);
  expect(first.turn).toMatchObject({ answer: 'Maple Oduya makes it.' });
  expect(first.turn.activity!.elsewhere).toBeUndefined();
  expect(own.chats.turns(chat)[0]!.activity!.given!.within).toBeUndefined();
  expect(first.thread.linked).toBe(false);

  asked = [];
  const { mine } = await own.wait(chat, async () => { session = await reload(chat); other = await watch(chat); }, { question: 'Shorter?', leaves: true });
  await finish(chat, mine);
  const next = await shown(chat, session, other);
  expect(mine()).toHaveLength(1);
  expect(mine()[0]!.sent).not.toMatch(OUTSIDE);
  expect(next.turn.activity!.apart).toBe(true);
  expect(own.chats.turns(chat)[1]!.activity!.given!.within).toEqual([own.plans]);
});

test.each([['stopped', 'POST', '/stop'], ['deleted', 'DELETE', '']] as const)('a question left while it waits, whose chat is %s in a second window, sends nothing, and every page is told', async (_name, method, path) => {
  const chat = start(true);
  let session!: Awaited<ReturnType<typeof reload>>;
  let other!: Awaited<ReturnType<typeof watch>>;
  const { mine } = await own.wait(chat, async () => {
    session = await reload(chat);
    other = await watch(chat);
    // The second window cannot ask in between.
    await expect(own.send(chat, 'And what else?', 'here')).rejects.toMatchObject({ code: 'generation_busy' });
    await own.call(method, `/api/chat/${chat}${path}`, method === 'POST' ? {} : undefined);
  }, { leaves: true });
  await other.ended;
  await until(() => !session.busy);
  expect(other.told.at(-1)).toEqual({ type: 'error', code: 'cancelled' });
  expect(session.read().reply).toBeUndefined();
  await expect(own.call('GET', `/api/chat/${chat}/answer`, undefined)).rejects.toMatchObject({ code: 'not_found' });
  await Bun.sleep(30);
  expect(mine()).toEqual([]);
  if (method === 'POST') expect(own.chats.turns(chat)).toEqual([]); else expect(own.chats.exists(chat)).toBe(false);
  expect(asked.filter((item) => item.endsWith('/send'))).toEqual([]);
});
