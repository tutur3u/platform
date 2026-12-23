import { afterEach, beforeEach, expect, test } from 'bun:test';
import { requests } from '../src/ui/request-activity';
import type { LiveEvent } from '../src/voice/types';
import { browserPage, eventually, rest } from './browser-page';

let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
let stops = 0;
const tell = (...events: LiveEvent[]) => { for (const event of events) stream!.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`)); };
const page = browserPage(async (url, init) => {
  const path = String(url);
  // As in a browser, the answer ends with the request.
  if (path === '/api/voice/live') return new Response(new ReadableStream({ start(controller) { stream = controller; init!.signal!.addEventListener('abort', () => controller.error(new DOMException('', 'AbortError'))); } }));
  if (/^\/api\/voice\/live\/.*\/stop$/.test(path)) { stops += 1; return Response.json({}); }
  if (path === '/api/voice/records') return Response.json({ on: true, agreed: true, nearby: false, natural: false });
  if (path.startsWith('/api/chat/')) return Response.json({ thread: { id: path.split('/').at(-1), scope: { kind: 'all' } }, studio: [], turns: [] });
  return Response.json({ error: 'not_found' }, { status: 404 });
});

const cleanUp: (() => void | Promise<void>)[] = [];
const put = (on: object, name: string, value: unknown) => {
  const found = Object.getOwnPropertyDescriptor(on, name);
  Object.defineProperty(on, name, { value, configurable: true, writable: true });
  cleanUp.push(() => { if (found) Object.defineProperty(on, name, found); else Reflect.deleteProperty(on, name); });
};
let track: { readyState: string; stop(): void; addEventListener(): void };
beforeEach(() => {
  stream = undefined; stops = 0;
  track = { readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {} };
  put(navigator, 'mediaDevices', { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) });
  put(globalThis, 'NodeFilter', { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 });
  put(globalThis, 'CustomEvent', (page as unknown as Record<string, unknown>).CustomEvent);
  put(globalThis, 'AudioContext', class {
    sampleRate = 16_000;
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return { connect() {}, disconnect() {} }; }
    async resume() {}
    async close() {}
  });
});
afterEach(async () => {
  for (const end of cleanUp.splice(0).reverse()) await end();
  // A request left open would count as work, here and for every test file after this one.
  await eventually(() => !requests.running());
});

const button = (name: string) => [...page.document.querySelectorAll('button, [role=menuitem]')].find((item) => (item.getAttribute('aria-label') ?? item.textContent)?.trim() === name);
const press = (name: string) => button(name)!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }) as never);

/** A talk with records under way, in which something was asked and answered. */
async function talking() {
  const [{ createRoot }, query, { VoiceChat }, { closeTalk, dropSpoken, ...spoken }, { I18nProvider }, router] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/voice-chat'),
    import('../src/ui/spoken'), import('../src/ui/i18n'), import('@tanstack/react-router'),
  ]);
  const id = `chat-${crypto.randomUUID()}`;
  const ends: boolean[] = [];
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = createRoot(page.document.getElementById('root') as unknown as Element);
  const Talk = () => <VoiceChat threadId={id} review={false} room={2_000} disabled={false} onText={() => {}} leave={() => {}} done={() => {}}
    onHold={(item) => { const held = closeTalk(id, item); return { update: held.update, end: (lost) => { ends.push(lost); if (lost) held.undo(false); else held.forget(); } }; }} />;
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: Talk }), history: router.createMemoryHistory() });
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes} /></query.QueryClientProvider></I18nProvider>);
  let there = true;
  const leave = async () => { if (!there) return; there = false; app.unmount(); await rest(); };
  cleanUp.push(async () => { await leave(); dropSpoken(id); client.clear(); });
  await eventually(() => Boolean(button('Start talking')) && !(button('Start talking') as unknown as HTMLButtonElement).disabled);
  press('Start talking');
  await eventually(() => Boolean(stream));
  tell({ type: 'ready', id: 'talk', limitMs: 540_000, records: true }, { type: 'heard', exchange: 0, text: 'When is the garden project due?' }, { type: 'said', exchange: 0, text: 'On Thursday.' });
  await eventually(() => /On Thursday/.test(page.document.body.textContent!));
  const kept = () => spoken.rows(spoken.spokenIn(id)).map((item) => item.mode === 'talk' ? item.state.turns.map((turn) => turn.text) : []);
  return { id, ends, leave, kept, ...spoken };
}

test('left while the last answer is saved, a talk that stands in the chat leaves nothing', async () => {
  const talk = await talking();
  await talk.leave();
  // Nothing listens any longer, and it is not known yet what becomes of it.
  expect([track.readyState, stops, talk.ends, talk.kept()]).toEqual(['ended', 1, [], []]);
  tell({ type: 'saved' }, { type: 'end', reason: 'stopped' });
  await eventually(() => talk.ends.length > 0);
  expect([talk.ends, talk.spokenIn(talk.id).windows]).toEqual([[false], []]);
});

test('one that could not be saved waits in its chat, with the words that came last', async () => {
  const talk = await talking();
  await talk.leave();
  tell({ type: 'heard', exchange: 1, text: 'And who waters it?' }, { type: 'unsaved', code: 'internal_error' }, { type: 'end', reason: 'stopped' });
  await eventually(() => talk.ends.length > 0);
  expect([talk.ends, talk.kept()]).toEqual([[true], [['When is the garden project due?', 'On Thursday.', 'And who waters it?']]]);
});

test('what is deleted while it is saved does not come back', async () => {
  const record = await talking();
  await record.leave();
  record.forgetErasedSpoken([]);
  tell({ type: 'said', exchange: 0, text: ' Late.' }, { type: 'unsaved', code: 'internal_error' }, { type: 'end', reason: 'stopped' });
  await eventually(() => record.ends.length > 0);
  expect(record.kept()).toEqual([['When is the garden project due?']]);
});

test('its chat is deleted while it is saved: nothing stays', async () => {
  const talk = await talking();
  await talk.leave();
  talk.forgetErasedSpoken([talk.id]);
  tell({ type: 'unsaved', code: 'not_found' }, { type: 'end', reason: 'stopped' });
  await eventually(() => talk.ends.length > 0);
  expect(talk.spokenIn(talk.id).windows).toEqual([]);
});

for (const [what, happen] of [
  ['the talk ended because something it had read was deleted', () => tell({ type: 'unsaved', code: 'not_found' }, { type: 'end', reason: 'changed' })],
  ['something was deleted for good while the window was open', async () => {
    (await import('../src/ui/spoken')).forgetErasedSpoken([]);
    tell({ type: 'unsaved', code: 'internal_error' }, { type: 'end', reason: 'closed' });
  }],
] as const) test(`only the person's own words are kept when ${what}`, async () => {
  const talk = await talking();
  await happen();
  await eventually(() => Boolean(button('New talk')));
  await talk.leave();
  expect(talk.kept()).toEqual([['When is the garden project due?']]);
});
