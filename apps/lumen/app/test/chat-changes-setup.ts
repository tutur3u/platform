import { ChatStore } from '../src/chat/store';
import { type ChatScope, observedChat } from '../src/chat/types';
import type { ChangeItem } from '../src/chat-changes/types';
import type { RawChange, Reading } from '../src/chat-changes/reader';
import { ChatChanges } from '../src/chat-changes/service';
import { HistoryStore } from '../src/data/history';
import { RecordTimelines } from '../src/data/record-timeline';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import { Facts } from '../src/facts/service';
import { type ModelSetting, stillChosen } from '../src/generate/chosen-model';
import type { Hold } from '../src/generate/counted';
import { LearningService } from '../src/learning/service';
import type { ChatPlans } from '../src/plan-card/service';
import { ModelCatalog } from '../src/model-catalog/service';
import { UsageStore } from '../src/usage/service';
import { temporaryHome } from './helpers';

export const say = (kind: RawChange['kind'], name: string, field = '', value = '', state: RawChange['state'] = 'new'): RawChange => ({ kind, name, field, value, state });
type Reply = { message?: Reading['message']; agrees?: boolean; changes?: RawChange[] } | string | (() => Promise<string> | string);

/** A chat over invented records, with a stand-in for the model that reads the messages. */
export function changesSetup() {
  const temp = temporaryHome();
  const store = new Store(openDatabase(':memory:'));
  const chats = new ChatStore(store, new UsageStore(store.db, new ModelCatalog(temp.home)));
  const relationships = new RelationshipStore(store.db, store.links);
  type Request = { system: string; prompt: string; provider: string; model: string; setting: ModelSetting; kept: () => void; hold?: Hold; format?: { name: string } };
  const requests: Request[] = [];
  const replies: Reply[] = [];
  /** The request for datasets and fields is one of its own. Without a reply here, the message wants none. */
  const setups = { requests: [] as Request[], replies: [] as object[] };
  /** What happens between asking and sending, such as a wait for the saved key. */
  const waiting: { work?: () => void } = {};
  /** What one request can cost at most, and what it does cost. */
  const costs = { most: 0.01 as number | null, real: 0.002 };
  /** Milliseconds that the service's clock is ahead. */
  const clock = { ahead: 0 };
  const generation = {
    workspaceText: async (request: Request) => {
      const { setting, kept, provider, model } = request;
      waiting.work?.();
      // As in the real one: both are looked at right before the words leave.
      stillChosen(setting, { provider, model, defaultModel: 'small' })();
      kept();
      request.hold?.(costs.most)(costs.real);
      if (request.format?.name === 'chat_setup') {
        setups.requests.push(request);
        return { text: JSON.stringify(setups.replies.shift() ?? { asks: false, rest: false, steps: [] }), model: request.model, usage: undefined };
      }
      requests.push(request);
      const reply = replies.shift() ?? {};
      const text = typeof reply === 'function' ? await reply() : typeof reply === 'string' ? reply : JSON.stringify({ message: 'request', agrees: false, changes: [], ...reply });
      return { text, model: request.model, usage: undefined };
    },
  };
  /** What the activity is told about changes that were saved without a press. */
  const told: [string, string][] = [];
  const make = (plans?: ChatPlans, isPrivate = false) => new ChatChanges(store, relationships, generation as never, undefined, () => Date.now() + clock.ahead, 1, plans, (action, id) => { told.push([action, id]); }, isPrivate);
  const changes = make();
  const places = store.createCollection({ name: 'Places', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'city', label: 'City', type: 'text' }] }).id;
  const contact = (name: string, data: object = {}) => store.createRecords('default-contacts', [{ name, ...data }])[0]!.id;
  const place = (name: string) => store.createRecords(places, [{ name }])[0]!.id;
  const chat = (scope: ChatScope = { kind: 'all' }) => chats.create({ scope }).id;
  let last = 0;
  /** Sends a message, stores its answer and lets it be read. */
  const send = async (thread: string, question: string, reply?: Reply, options: { answer?: string; replace?: string; by?: ChatChanges; pasted?: true; dayFirst?: true } = {}) => {
    // Two messages of one test can come in the same millisecond, which never happens to a person.
    while (Date.now() <= last) await Bun.sleep(1);
    const sent = (options.by ?? changes).sending(!options.pasted, undefined, options.dayFirst);
    if (reply !== undefined) replies.push(reply);
    const observed = observedChat(chats.detail(thread));
    const turn = chats.append(thread, { question, answer: options.answer ?? 'An answer.', sources: [], provider: 'fixture', model: 'small' }, { observed, replace: options.replace }).turns.at(-1)!;
    (options.by ?? changes).answered(thread, turn, sent, options.replace);
    await (options.by ?? changes).idle();
    last = Date.now();
    // A message that was not read leaves no reply for the next one.
    replies.length = 0;
    return turn;
  };
  /** A message without its reading, as when several come one after the other. */
  const append = (thread: string, question: string, answer = 'Fine.') => chats.append(thread, { question, answer, sources: [], provider: 'fixture', model: 'small' }).turns.at(-1)!;
  const items = (thread: string) => changes.thread(thread).items;
  /** A press on a card as it was shown, by this window or another. */
  const press = (item: ChangeItem, action: string, body?: object, by = changes) => by.act(item.threadId, item.id, action, { ...body, updatedAt: item.updatedAt });
  const pressAll = (turnId: string, action: string, shown: ChangeItem[]) => changes.all(shown[0]!.threadId, turnId, { action, items: shown.map(({ id, updatedAt }) => ({ id, updatedAt })) });
  const act = (thread: string, action: string, body?: object, at = 0) => press(items(thread)[at]!, action, body);
  /** Sends a message and presses Save on its last card. */
  const saved = async (thread: string, question: string, reply: Reply, body?: object) => { const turn = await send(thread, question, reply); act(thread, 'apply', body, items(thread).length - 1); return turn; };
  const versions = (id: string) => new HistoryStore(store).list(id).versions;
  const everything = () => JSON.stringify(['records', 'record_versions', 'record_relationships', 'facts', 'links'].map((table) => store.db.query(`SELECT * FROM ${table} ORDER BY rowid`).all()));
  return { temp, store, chats, relationships, changes, make, told, requests, replies, setups, waiting, costs, clock, places, contact, place, chat, append, send, saved, items, act, press, pressAll, versions, everything,
    data: (id: string) => store.getRecord(id).data, facts: new Facts(store), learning: new LearningService(store, relationships), timeline: new RecordTimelines(store),
    close: () => { changes.close(); store.db.close(); temp.cleanup(); } };
}
export type Setup = ReturnType<typeof changesSetup>;
