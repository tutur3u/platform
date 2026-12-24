import type { PageRef } from '../src/chat-page/types';
import type { SentTag } from '../src/chat-tags/sent';
import { ChatStore } from '../src/chat/store';
import { type ChatScope, observedChat } from '../src/chat/types';
import type { ErasePlan } from '../src/data/erase-types';
import { GenerationService } from '../src/generate/service';
import type { Generator, TextInput } from '../src/generate/types';
import type { ContextRoom } from '../src/local-ai/context-room';
import { ModelCatalog } from '../src/model-catalog/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { fakeStudio, openWith } from './fake-lm-studio';
import { asShown } from './fixtures/box-says';
import { temporaryHome } from './helpers';

export type Reply = (input: TextInput) => string;
/** The number a model would cite for a record, read from what it was sent last. */
export const numberIn = (input: Pick<TextInput, 'messages'>, words: string) => {
  const line = input.messages.map(({ content }) => content).join('\n').split('\n').findLast((text) => /^\[\d+\]/.test(text) && text.includes(words));
  return Number(/^\[(\d+)\]/.exec(line ?? '')?.[1] ?? 0);
};

/** Chats with an invented model that keeps all it is sent: "cloud" names no limit, "local" has a window. */
export function talk(cleanup: (() => void)[], room: ContextRoom = { tokens: 32_768, chars: 40_000, reply: 8_192, bytes: 20_000_000_000 }) {
  const app = openWith(fakeStudio({ loaded: 32_768 }).fetcher, cleanup);
  const calls: (TextInput & { provider: string })[] = [];
  let reply: Reply = () => 'Yes.';
  const made = (id: string, more: Partial<Generator> = {}): Generator => ({
    id, label: id, defaultModel: 'm', ready: async () => true, generate: async () => [],
    prepareText: async () => async (input: TextInput) => { input.still?.(); calls.push({ ...input, provider: id }); return reply(input); }, ...more,
  });
  const generation = new GenerationService(app.store, [made('cloud'), made('local', { local: true, room: async () => room })]);
  const prices = temporaryHome();
  cleanup.push(prices.cleanup);
  const chats = new ChatStore(app.store, new UsageStore(app.store.db, new ModelCatalog(prices.home)));
  const post = (path: string, body: unknown) => new Request(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  /** Asks in a chat as the page does, and returns what the model was sent. */
  const ask = async (chat: string, question: string, answer: string | Reply = 'Yes.', { provider = 'cloud', locale = 'en', thinking = 'standard', replace, page, tags }: { provider?: string; locale?: string; thinking?: string; replace?: string; page?: PageRef; tags?: SentTag[] } = {}) => {
    reply = typeof answer === 'string' ? () => answer : answer;
    const response = await dispatch(chatRoutes(chats, generation), post(`/api/chat/${chat}/send`,
      { question, provider, model: 'm', thinking, locale, replace, page, tags: asShown(app.store, chats.get(chat).scope, tags), observed: observedChat(chats.detail(chat)) })) as Response;
    const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line) as { type: string; code?: string });
    if (events.at(-1)?.type !== 'done') throw new Error(`The question failed: ${events.at(-1)?.code}`);
    const input = calls.at(-1)!;
    return { input, last: input.messages.at(-1)!.content, all: JSON.stringify(input.messages), turn: chats.turns(chat).at(-1)! };
  };
  const erase = async (id: string) => {
    const plan = await dispatch(app.routes, new Request(`http://localhost/api/records/${id}/erase`)) as ErasePlan;
    await dispatch(app.routes, post(`/api/records/${id}/erase`, { token: plan.token, confirm: true }));
  };
  return { app, chats, calls, ask, erase, open: (scope: ChatScope = { kind: 'all' }) => chats.create({ scope }).id };
}
