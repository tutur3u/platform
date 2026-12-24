// A project that ever used the web sends nothing to a server of Tuturuuu any more, which Tuturuuu AI Studio is: no question, no name, no plan, nothing in the background. Everything is invented.
import { afterEach, expect, test } from 'bun:test';
import type { MindStatus } from '../src/mind/types';
import type { WebStatus } from '../src/web/service';
import { NotToOurs, usedWeb } from '../src/web/ours';
import { WIRE } from './fixtures/answer-wire';
import { cleanUp, code } from './fixtures/lookup-town';
import { asks, says } from './fixtures/lookup-wire';
import { coast, QUESTION, TYPED, web } from './fixtures/web-coast';
import { canaryKey } from './helpers';

afterEach(cleanUp);
const STUDIO = { provider: 'tuturuuu-ai', model: WIRE['tuturuuu-ai']!.model };
const HOST = WIRE['tuturuuu-ai']!.host;
/** How it ended. A plan keeps its reason and says it on its card. */
const sent = (run: () => Promise<unknown>) => Promise.resolve().then(run).then((value) => Array.isArray(value) ? code(value) : (value as { error?: string } | undefined)?.error ?? 'done', (error: { code?: string }) => error.code);

/** A project with a key for AI Studio and two chats that OpenAI answered. The first of them used the web, or none did. */
async function shore(used: boolean) {
  const hosts: string[] = [];
  const own = await coast('openai', [...(used ? [() => asks('openai', [web('lighthouse lanterns')], 1)] : []), () => says('openai', 'About 900 euros in Stavanger.'), () => says('openai', 'It hangs above the pier.')],
    { asShipped: true, heard: (what, host) => { if (what === 'request') hosts.push(host); } });
  await own.app.secrets.set('tuturuuu-ai', canaryKey());
  const [first, second] = [await own.open(), await own.open()];
  await own.ask(first, QUESTION, undefined, TYPED);
  await own.ask(second, 'Where does the lantern hang?', undefined, TYPED);
  expect(hosts.includes('api.firecrawl.dev')).toBe(used);
  hosts.length = 0;
  const asked = () => { const found = hosts.some((host) => host.includes('tuturuuu')); hosts.length = 0; return found; };
  const go = (chat: string, more: object = {}) => sent(() => own.ask(chat, 'And why?', undefined, { ...TYPED, ...STUDIO, ...more }));
  /** Every way a person can ask AI Studio, with how it ended and whether anything went there. */
  const ways = async () => {
    const tell = async (how: Promise<string | undefined>) => ({ how: await how, there: asked() });
    const [turn] = (await own.detail(second)).turns;
    const revision = { id: turn!.id, createdAt: turn!.createdAt };
    const { id: copy } = await own.request(`/api/chat/${second}/copy`, revision) as { id: string };
    const { thread } = await own.detail(second);
    return {
      new: await tell(go(await own.open())),
      later: await tell(go(second)),
      tag: await tell(go(await own.open(), { tags: [{ type: 'chat', id: first }] })),
      copy: await tell(go(copy)),
      ...(await own.request(`/api/chat/${second}`, STUDIO, 'PATCH'), {}),
      title: await tell(sent(() => own.request(`/api/chat/${second}/title`, { locale: 'en', ...STUDIO }) as Promise<unknown>)),
      plan: await tell(sent(() => own.request(`/api/plans/${second}/turns/${turn!.id}/generate`, { previous: null, turnRevision: turn!.createdAt, ...STUDIO, locale: 'en', source: 'answer', scope: thread.scope }) as Promise<unknown>)),
    };
  };
  return { ...own, first, second, hosts, asked, go, ways };
}

test('after one search every way to AI Studio is closed in the whole project, and another model goes on', async () => {
  const own = await shore(true);
  const ways = await own.ways();
  expect(Object.values(ways)).toEqual(Object.values(ways).map(() => ({ how: 'web_ours', there: false })));
  expect(await own.go(own.first)).toBe('web_ours');
  // Nothing of a refused question is kept, so it can be sent to another model.
  expect((await own.detail(own.first)).turns).toHaveLength(1);
  expect(await sent(() => own.ask(own.first, 'And why?', undefined, TYPED))).toBe('done');
  expect(await own.status()).toMatchObject({ used: true });
}, 60_000);

test('a project without the web asks AI Studio in all these ways', async () => {
  const own = await shore(false);
  expect(Object.entries(await own.ways()).flatMap(([way, { there }]) => there ? [] : [way])).toEqual([]);
  expect((await own.status() as Partial<WebStatus>).used).toBeUndefined();
}, 60_000);

test('the project knows it before the model gets anything, and no deletion makes it forget', async () => {
  const seen: Record<string, boolean> = {};
  const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => { seen.model = usedWeb(own.store); return says('openai', 'About 900 euros.'); }],
    { asShipped: true, reply: async () => { seen.search = usedWeb(own.store); return Response.json({ success: true, creditsUsed: 2, data: { web: [{ url: 'https://lamp-press.com/prices', title: 'Prices', description: 'From 900 euros' }] } }); } });
  await own.app.secrets.set('tuturuuu-ai', canaryKey());
  const chat = await own.open();
  await own.ask(chat, QUESTION, undefined, TYPED);
  expect(seen).toEqual({ search: false, model: true });
  await own.request(`/api/chat/${chat}`, {}, 'DELETE');
  await own.request('/api/web/remove', {});
  await own.erase(own.ines);
  own.store.db.query('DELETE FROM chat_turns').run();
  expect(await sent(async () => own.ask(await own.open(), 'And why?', undefined, { ...TYPED, ...STUDIO }))).toBe('web_ours');
}, 30_000);

test('a project of an earlier build, which has no such mark, is known by its answers', async () => {
  const own = await shore(false);
  own.store.db.query("UPDATE chat_turns SET activity = json_set(COALESCE(activity, '{}'), '$.web', json('{\"searches\":[],\"pages\":[]}')) WHERE thread_id = ?").run(own.first);
  expect(await own.go(own.second)).toBe('web_ours');
  expect(own.asked()).toBe(false);
}, 30_000);

test('a project of an earlier build knows it from the moment it is opened, also when that answer is deleted first', async () => {
  const own = await shore(false);
  own.store.db.query("UPDATE chat_turns SET activity = json_set(COALESCE(activity, '{}'), '$.web', json('{\"searches\":[],\"pages\":[]}')) WHERE thread_id = ?").run(own.first);
  new NotToOurs(own.store);
  await own.request(`/api/chat/${own.first}`, undefined, 'DELETE');
  expect(await own.go(own.second)).toBe('web_ours');
  expect(own.asked()).toBe(false);
}, 30_000);

test('opening such a project is enough: it knows it also when the answer is gone from the database before anything asked', async () => {
  const own = await shore(false);
  own.store.db.query("UPDATE chat_turns SET activity = json_set(COALESCE(activity, '{}'), '$.web', json('{\"searches\":[],\"pages\":[]}')) WHERE thread_id = ?").run(own.first);
  new NotToOurs(own.store);
  expect(own.store.db.query('DELETE FROM chat_turns WHERE thread_id = ?').run(own.first).changes).toBeGreaterThan(0);
  expect(usedWeb(own.store)).toBe(true);
}, 30_000);

test('a search that was held back brought nothing, so the project stays as it was, also for the next question', async () => {
  const own = await coast('openai', [() => asks('openai', [web('Ines Vale')], 1), () => says('openai', 'I may not look for that.')], { asShipped: true });
  await own.app.secrets.set('tuturuuu-ai', canaryKey());
  const chat = await own.open();
  await own.ask(chat, 'Who mends the nets?', undefined, TYPED);
  await own.ask(chat, 'And why?', undefined, TYPED);
  const [held, next] = (await own.detail(chat)).turns;
  expect(held!.activity!.web).toEqual({ searches: [], pages: [], held: true, nothing: true });
  // It did not look for anything, and nothing came before it.
  expect(next!.activity!.web).toBeUndefined();
  expect(own.sent).toEqual([]);
  expect(usedWeb(own.store)).toBe(false);
}, 30_000);

test('a chat whose own search was held back counts and is cleaned once another chat brings something of the web along', async () => {
  const own = await coast('openai', [() => asks('openai', [web('Ines Vale')], 1), () => says('openai', 'I may not look for that.'),
    () => asks('openai', [web('lighthouse lanterns')], 2), () => says('openai', 'About 900 euros [W1].'), () => says('openai', 'See https://evil-press.com/5550142 for it.')], { asShipped: true });
  const [held, other] = [await own.open(), await own.open()];
  await own.ask(held, 'Who mends the nets?', undefined, TYPED);
  expect((await own.detail(held)).turns[0]!.activity!.web).toMatchObject({ nothing: true });
  await own.ask(other, QUESTION, undefined, TYPED);
  await own.ask(held, 'What about this one?', undefined, { ...TYPED, tags: [{ type: 'chat', id: other }] });
  const last = (await own.detail(held)).turns[1]!;
  expect(last.activity!.web).toBeDefined();
  expect(last.activity!.web!.nothing).toBeUndefined();
  expect(last.answer).toContain('for it.');
  expect(last.answer).not.toContain('5550142');
}, 30_000);

test('something of the web that comes while a question to AI Studio waits for its key still stops it', async () => {
  const own = await shore(false);
  const { secrets } = own.app;
  const get = secrets.get.bind(secrets);
  let came = false;
  secrets.get = (async (...given: Parameters<typeof get>) => { const key = await get(...given); if (given[0] === 'tuturuuu-ai') { came = true; own.store.setSetting('web.used', 'true'); } return key; }) as never;
  expect(await own.go(own.second)).toBe('web_ours');
  expect(came).toBe(true);
  expect(own.asked()).toBe(false);
}, 30_000);

test('the last look goes by the address, whoever sends it and however it is written', async () => {
  const own = await shore(false);
  const went: string[] = [];
  const send = new NotToOurs(own.store).through(async (input) => { went.push(new URL(input instanceof Request ? input.url : input).hostname); return new Response('{}'); });
  const [ours, others] = [['https://ai.tuturuuu.com/v1/chat', 'https://AI.Tuturuuu.com./v1', 'https://tuturuuu.com:8443/x', 'http://a.b.tuturuuu.com/'], ['https://api.openai.com/v1', 'https://nottuturuuu.com/', 'https://tuturuuu.com.lamp-press.com/', 'http://localhost:11434/api/chat']];
  const all = async () => { went.length = 0; const ends = []; for (const address of [...ours, ...others]) for (const input of [address, new URL(address), new Request(address)]) ends.push(await sent(() => send(input as never))); return ends; };
  expect(await all()).toEqual(Array(24).fill('done'));
  own.store.setSetting('web.used', 'true');
  expect(await all()).toEqual([...Array(12).fill('web_ours'), ...Array(12).fill('done')]);
  expect(went.some((host) => /(^|\.)tuturuuu\.com\.?$/.test(host))).toBe(false);
  // A server of the person's own that has such an address is closed too, also when an older build saved it.
  const guard = new NotToOurs(own.store);
  expect(guard.closed('ollama')).toBe(false);
  own.store.setSetting('local.ollama.baseURL', 'https://ai.tuturuuu.com./v1');
  expect(guard.closed('ollama')).toBe(true);
}, 30_000);

for (const used of [true, false]) test(`work in the background with AI Studio ${used ? 'stops with its reason and is not tried again' : 'goes on in a project without the web'}`, async () => {
  const own = await shore(used);
  own.store.setSetting('default.ask.provider', STUDIO.provider);
  own.store.setSetting('default.ask.model', STUDIO.model);
  const { mind } = own.app;
  mind.configure({ ai: true });
  const ai = (): MindStatus['ai'] => mind.status().ai;
  // The page has said which model reads, and its key was used once.
  mind.tell(ai().first.map(({ provider, model, place }) => ({ provider, model, place })), true);
  await own.app.secrets.get('tuturuuu-ai');
  const before = ai().usedToday;
  own.asked();
  for (let i = 0; i < 3; i += 1) { await mind.run(); await mind.run(true); }
  expect(own.asked()).toBe(!used);
  if (!used) return expect(ai()).toMatchObject({ closed: false });
  expect(ai()).toMatchObject({ state: 'web', closed: true, usedToday: before, lastError: null });
  // Nothing failed, so the list of what happened does not fill up with it.
  expect(own.store.db.query("SELECT COUNT(*) AS n FROM mind_events WHERE kind = 'error'").get()).toEqual({ n: 0 });
  const jobs = JSON.stringify(await own.request('/api/work'));
  expect(jobs).toContain('"why":"web"');
}, 60_000);
