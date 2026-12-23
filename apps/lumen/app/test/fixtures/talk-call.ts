// A spoken talk in an invented workshop, with a pretend Google. Shared by the tests of a talk that may look into records.
import { type ChatScope, observedChat } from '../../src/chat/types';
import { setRecords } from '../../src/live-talk/switch';
import type { VoiceServices } from '../../src/server/voice-routes';
import type { LiveEvent, Lookup } from '../../src/voice/types';
import { canaryKey } from '../helpers';
import { talk } from '../talk';
import { eventReader, fakeLive, serveVoice } from './voice-live';

export const KEY = canaryKey();
/** What a test file ends after each test. */
export const cleanup: (() => void)[] = [];
export const cleanUp = () => { while (cleanup.length) cleanup.pop()!(); };

/** An invented lamp workshop: plans that name their crew, which is a dataset of its own, and enough else that not all of it fits. */
export function workshop() {
  const own = talk(cleanup);
  const { store } = own.app;
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const crew = store.createCollection({ name: 'Crew', fields: [text('name', 'Name'), text('skill', 'Skill')] }).id;
  const plans = store.createCollection({ name: 'Plans', fields: [text('title', 'Title'), text('body', 'Body'), { key: 'due', label: 'Due', type: 'date' }, { key: 'crew', label: 'Crew', type: 'relation', target: crew }] }).id;
  const [maple] = store.createRecords(crew, [{ name: 'Maple Oduya', skill: 'Blows amber glass.' }], 'user').map(({ id }) => id) as [string];
  const [lantern, kiln] = store.createRecords(plans, [{ title: 'Lantern workshop', body: 'Paper lanterns for the river evening.', due: '2020-02-03', crew: maple }, { title: 'Kiln repair', body: 'The door sticks.' },
    ...Array.from({ length: 60 }, (_, n) => ({ title: `Filler ${n}`, body: `Crate number ${n} stands in the hall. ${'Nothing else is known. '.repeat(12)}` }))], 'user').map(({ id }) => id) as [string, string];
  return { ...own, store, crew, plans, maple, lantern, kiln };
}

/** A talk in a chat of the workshop. The switch is on unless `off`. */
export async function call(own: ReturnType<typeof workshop>, scope: ChatScope = { kind: 'all' }, { off = false, limits = {}, chat = own.open(scope) }: { off?: boolean; limits?: VoiceServices['limits']; /** One that is there already. */ chat?: string } = {}) {
  if (!off) setRecords(own.store, { on: true, paid: true });
  const google = fakeLive();
  const app = serveVoice(cleanup, KEY, { connect: google.connect, records: { store: own.store, chat: own.chats }, limits: { checkMs: 15, ...limits } });
  const response = await app.post('live', { consent: true, voice: 'Kore', language: 'en', chat: { id: chat, observed: observedChat(own.chats.detail(chat)) } });
  const events: LiveEvent[] = [];
  // A test can end before its talk does.
  const read = async () => { const reader = eventReader(response); for (let event = await reader.next(); event; event = await reader.next()) events.push(event); };
  const pump = response.ok ? read().catch(() => {}) : Promise.resolve();
  const until = async (ready: () => boolean) => { for (let wait = 0; wait < 400 && !ready(); wait += 1) await Bun.sleep(5); if (!ready()) throw new Error(`Nothing came: ${JSON.stringify(events.slice(-3))}`); };
  if (response.ok) await until(() => events.length > 0);
  let calls = 0;
  /** Gemini asks for something, and gets this. */
  const look = async (name: string, input: Record<string, unknown> = {}) => {
    const id = `call-${calls += 1}`;
    google.say({ type: 'call', id, name, input });
    await until(() => google.results.some((result) => result.id === id));
    return google.results.find((result) => result.id === id)!;
  };
  /** A whole exchange with one search. */
  const say = async (question: string, answer: string, query = question) => {
    const saved = events.filter(({ type }) => type === 'saved' || type === 'unsaved').length;
    google.speak('user', question);
    const found = await look('search_records', { query });
    google.speak('model', answer);
    google.say({ type: 'idle' });
    await until(() => events.filter(({ type }) => type === 'saved' || type === 'unsaved').length > saved);
    return found;
  };
  const lookups = () => [...new Map(events.flatMap((event) => event.type === 'lookup' ? [[event.lookup.id, event.lookup] as [number, Lookup]] : [])).values()];
  const ended = async () => { await pump; return events.at(-1); };
  const ready = events[0]?.type === 'ready' ? events[0] : undefined;
  return { ...app, google, chat, response, events, until, look, say, lookups, ended, ready, turns: () => own.chats.turns(chat) };
}
