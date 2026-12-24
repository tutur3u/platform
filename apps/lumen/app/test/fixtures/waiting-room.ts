// Limited chats with models that answer only when the test lets them, so that a question can wait in line behind others.
import { expect } from 'bun:test';
import type { SentTag } from '../../src/chat-tags/sent';
import { AnswerRuns, AT_ONCE } from '../../src/chat/runs';
import { observedChat } from '../../src/chat/types';
import { GenerationService } from '../../src/generate/service';
import type { TextInput } from '../../src/generate/types';
import { chatRoutes } from '../../src/server/chat-routes';
import { dispatch } from '../../src/server/router';
import { asShown } from './box-says';
import { cleanup, limitedWorkshop } from './limited-chat';

export const ASKED = 'Who makes the Lantern workshop, who pays and what comes before?';
export const until = async (ready: () => boolean) => { for (let tries = 0; tries < 600 && !ready(); tries += 1) await Bun.sleep(5); expect(ready()).toBe(true); };

/** The workshop with models that answer only when the test lets them. */
export function waitingRoom() {
  const own = limitedWorkshop();
  const { app: { store }, chats } = own;
  const requests: { sent: string; end: (text?: string) => void }[] = [];
  const model = (id: string, local: boolean) => ({
    id, label: id, defaultModel: 'm', local, ready: async () => true, generate: async () => [],
    ...(local ? { room: async () => ({ tokens: 32_768, chars: 40_000, reply: 8_192, bytes: 20_000_000_000 }) } : {}),
    prepareText: async () => (input: TextInput) => new Promise<string>((resolve, reject) => {
      input.still?.();
      input.signal.addEventListener('abort', () => reject(new Error('ended')), { once: true });
      requests.push({ sent: JSON.stringify(input.messages), end: (text = 'Yes.') => resolve(text) });
    }),
  });
  const runs = new AnswerRuns(chats.erasures, chats.exists);
  cleanup.push(() => runs.close());
  const told: unknown[] = [];
  const changes = { sending: (...sent: unknown[]) => { told.push(sent[3]); return {} as never; }, answered: () => {} };
  const routes = chatRoutes(chats, new GenerationService(store, [model('online', false), model('here', true)] as never), undefined, changes, undefined, runs);
  const call = async (method: string, path: string, body: unknown) => await dispatch(routes, new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  /** With `leaves` the page is gone once Lumen has the question. */
  const send = async (chat: string, question: string, provider: string, { leaves, ...more }: { leaves?: boolean; replace?: string; thinking?: string; tags?: SentTag[] } = {}) => {
    const response = await call('POST', `/api/chat/${chat}/send`, { question, provider, model: 'm', observed: observedChat(chats.detail(chat)), ...more, tags: asShown(store, chats.get(chat).scope, more.tags) }) as Response;
    if (leaves) { await response.body!.cancel(); return { type: 'left' }; }
    return response.text().then((text) => JSON.parse(text.trim().split('\n').at(-1)!) as { type: string; code?: string });
  };
  /** Every place is taken, then the question is sent, and `meanwhile` happens while it waits. */
  const wait = async (chat: string, meanwhile: () => unknown, { provider = 'here', question = ASKED, ...more }: { provider?: string; question?: string; thinking?: string; replace?: string; leaves?: boolean; tags?: SentTag[] } = {}) => {
    const taken = AT_ONCE[provider === 'here' ? 'local' : 'online'];
    const from = requests.length;
    for (let n = 0; n < taken; n += 1) void send(own.open(), `Hello ${n}?`, provider);
    await until(() => requests.length === from + taken);
    const ended = send(chat, question, provider, more);
    await until(() => runs.list().some((run) => run.chat === chat && run.state === 'waiting'));
    await meanwhile();
    expect(requests).toHaveLength(from + taken);
    for (const { end } of requests.slice(from)) end();
    return { ended, mine: () => requests.slice(from + taken) };
  };
  /** Its answer in one or more requests, each let go at once. */
  const answered = async ({ ended, mine }: Awaited<ReturnType<typeof wait>>) => {
    let last: Awaited<typeof ended> | undefined;
    void ended.then((event) => { last = event; });
    for (let done = 0; !last; await Bun.sleep(2)) if (mine().length > done) mine()[done++]!.end();
    return { last, sent: mine().map(({ sent }) => sent) };
  };
  const choose = (chat: string, linked: boolean) => call('PATCH', `/api/chat/${chat}`, { linked });
  return { ...own, requests, runs, told, call, send, wait, answered, choose };
}
