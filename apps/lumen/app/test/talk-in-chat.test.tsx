import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { LiveEvent } from '../src/voice/types';
import { browserPage, eventually, rest } from './browser-page';
import { type Switch, SWITCHES } from '../src/switches';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep', 'talkInChat');

const ID = 'a-chat';
let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
let asked: string[] = [];
let agreed = true;
let turns: { id: string; provider: string; question: string; answer: string }[] = [];
const tell = (...events: LiveEvent[]) => { for (const event of events) stream!.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`)); };
const page = browserPage(async (url, init) => {
  const path = String(url);
  asked.push(`${init?.method ?? 'GET'} ${path}`);
  // As in a browser, a talk that is given up ends its request. One left open would count as running for every test file after this one.
  if (path === '/api/voice/live') return new Response(new ReadableStream({ start(controller) {
    stream = controller;
    init?.signal?.addEventListener('abort', () => { try { controller.error(init.signal!.reason); } catch { /* It is over. */ } });
  } }));
  if (/^\/api\/voice\/live\/.*\/stop$/.test(path)) return Response.json({});
  if (path === '/api/voice/records') return Response.json({ on: agreed, agreed, nearby: false, natural: false });
  if (path.startsWith('/api/chat/')) return Response.json({ thread: { id: ID, scope: { kind: 'all' } }, studio: [], turns });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const cleanUp: (() => void | Promise<void>)[] = [];
const put = (on: object, name: string, value: unknown) => {
  const found = Object.getOwnPropertyDescriptor(on, name);
  Object.defineProperty(on, name, { value, configurable: true, writable: true });
  cleanUp.push(() => { if (found) Object.defineProperty(on, name, found); else Reflect.deleteProperty(on, name); });
};
let tracks: { readyState: string; stop(): void; addEventListener(): void }[];
beforeEach(() => {
  stream = undefined; asked = []; tracks = []; agreed = true;
  turns = [{ id: 'old', provider: 'google', question: 'Before?', answer: 'On Thursday.' }];
  put(navigator, 'mediaDevices', { getUserMedia: async () => {
    const track = { readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {} };
    tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  } });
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
afterEach(async () => { for (const end of cleanUp.splice(0).reverse()) await end(); });

const { document } = page;
const text = (selector: string) => document.querySelector(selector)?.textContent ?? '';
const button = (name: string) => [...document.querySelectorAll('button, [role=menuitem]')].find((item) => (item.getAttribute('aria-label') ?? item.textContent)?.trim() === name) as unknown as HTMLButtonElement | undefined;
const fire = (type: string, on: { dispatchEvent(event: never): unknown }, more: object = {}) =>
  on.dispatchEvent(Object.assign(new (page as unknown as { Event: typeof Event }).Event(type, { bubbles: true, cancelable: true }), more) as never);
const press = (name: string) => fire('click', button(name)! as never);
const phase = () => document.querySelector('[data-talk]')?.getAttribute('data-talk');
const mics = () => tracks.map(({ readyState }) => readyState);

/** The question box of one chat with the places for a talk, as the Chat page has them. */
async function chat() {
  const [{ createRoot }, query, { VoiceControls }, { useTalkPlace }, spoken, { I18nProvider }, router] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/voice-controls'), import('../src/ui/talk-place'),
    import('../src/ui/spoken'), import('../src/ui/i18n'), import('@tanstack/react-router'),
  ]);
  const seen = { text: '', opens: undefined as ReturnType<typeof useTalkPlace>['opens'] | undefined };
  const Page = () => {
    const talk = useTalkPlace();
    seen.opens = talk.opens;
    return <div data-locked={talk.on || undefined}>
      <div ref={talk.setLog} /><div ref={talk.setDock} />
      <div id="box" hidden={talk.open}><VoiceControls threadId={ID} place={talk.place} review={false} room={2_000} disabled={false} onText={(words) => { seen.text = words; }} /></div>
    </div>;
  };
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = createRoot(document.getElementById('root') as unknown as Element);
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: Page }), history: router.createMemoryHistory() });
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes} /></query.QueryClientProvider></I18nProvider>);
  let there = true;
  const leave = async () => {
    if (!there) return;
    there = false;
    app.unmount();
    // A talk that is left waits a moment for its last answer. Here nothing else ends it before the next file runs.
    try { tell({ type: 'end', reason: 'stopped' }); } catch { /* No talk, or one that is over. */ }
    await rest();
  };
  cleanUp.push(async () => { await leave(); spoken.dropSpoken(ID); client.clear(); });
  await eventually(() => Boolean(button('Voice')));
  // The menu of the button cannot open in this page. An earlier talk is opened again, and a new one asked for there.
  const ask = async () => {
    const { IDLE_CALL } = await import('../src/ui/lib/voice-call');
    spoken.openKept(ID, spoken.keptTalk({ ...IDLE_CALL, turns: [{ id: 0, exchange: 0, role: 'user', text: 'Earlier.' }] }));
    await eventually(() => phase() === 'over');
    press('New talk');
    await eventually(() => phase() === 'asks');
  };
  const start = async () => {
    await ask();
    await eventually(() => button('Start talking')?.disabled === false);
    press('Start talking');
    await eventually(() => Boolean(stream));
    tell({ type: 'ready', id: 'talk', limitMs: 540_000, records: agreed });
    await eventually(() => text('[data-talk]').includes('Listening'));
  };
  return { seen, leave, ask, start, ...spoken };
}

test('it asks in the page first: no window, no microphone and nothing sent until Start is pressed', async () => {
  agreed = false;
  const { ask } = await chat();
  await ask();
  await rest(100);
  expect([mics(), asked.filter((item) => item.includes('/live')), document.querySelector('[role=dialog]'), document.querySelector('#box')!.hasAttribute('hidden')]).toEqual([[], [], null, true]);
  expect(text('[data-talk]')).toContain('Your microphone audio goes to Google until you end the talk.');
  expect(text('[data-talk]')).toContain('This talk is not saved in the chat.');
  // Looking things up is agreed to in the same place, with the same words.
  fire('click', document.querySelector('[data-talk] [role=switch]')! as never);
  await eventually(() => text('[data-talk]').includes('Before Gemini reads your records'));
  expect([button('Turn on')!.disabled, button('Start talking')]).toEqual([true, undefined]);
  press('Close');
  await eventually(() => phase() === undefined);
  expect([mics(), document.querySelector('#box')!.hasAttribute('hidden')]).toEqual([[], false]);
});

test('a live answer shows the page name like a written answer', async () => {
  const { start } = await chat();
  await start();
  tell({ type: 'heard', exchange: 0, text: 'Where?' }, { type: 'said', exchange: 0, text: 'See [Harbour](https://quay.example/map).' });
  const answer = '[data-talk-turn] .chat-theirs .lumen-markdown';
  await eventually(() => text(answer).includes('Harbour'));
  expect(text(answer)).toContain('See Harbour.');
  expect(document.querySelector(`${answer} a[href]`)).toBeNull();
});

test('what is said stands behind the messages until its saved message is there, and the box comes back after End', async () => {
  const { start, spokenIn } = await chat();
  await start();
  expect([mics(), phase(), Boolean(document.querySelector('[data-working]')), Boolean(document.querySelector('[data-locked]'))]).toEqual([['live'], 'on', true, true]);
  tell({ type: 'heard', exchange: 0, text: 'When is the garden due?' }, { type: 'said', exchange: 0, text: 'On Thursday.' });
  // The same answer stands in an older message, which is not its own.
  await eventually(() => text('[data-talk-log]').includes('On Thursday.'));
  expect(document.querySelectorAll('[data-talk-turn] .chat-bubble')).toHaveLength(2);
  turns = [...turns, { id: 'new', provider: 'google', question: 'When is the garden due?', answer: 'On Thursday.' }];
  tell({ type: 'saved' }, { type: 'heard', exchange: 1, text: 'And then?' });
  await eventually(() => document.querySelectorAll('[data-talk-turn]').length === 1 && text('[data-talk-log]').includes('And then?'));
  press('End');
  await eventually(() => text('[data-talk]').includes('Saving the talk'));
  expect([mics(), Boolean(document.querySelector('[data-working]'))]).toEqual([['ended'], true]);
  tell({ type: 'end', reason: 'stopped' });
  await eventually(() => phase() === undefined);
  expect([document.querySelector('#box')!.hasAttribute('hidden'), document.querySelector('[data-talk-log]'), spokenIn(ID).windows]).toEqual([false, null, []]);
});

test('nothing else opens a microphone while a talk is on', async () => {
  const { start, spokenIn, keepSpoken, openKept, keptTalk } = await chat();
  await start();
  fire('keydown', page as never, { code: 'Space', key: ' ', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, repeat: false });
  await rest(100);
  expect([mics(), spokenIn(ID).dictations]).toEqual([['live'], []]);
  // Something kept is opened again, as Undo does: it waits, and the talk goes on.
  const { IDLE_CALL } = await import('../src/ui/lib/voice-call');
  const item = keptTalk({ ...IDLE_CALL, turns: [{ id: 0, exchange: 0, role: 'user', text: 'Earlier.' }] });
  keepSpoken(ID, item);
  openKept(ID, item);
  await rest();
  expect([mics(), phase(), spokenIn(ID).windows.length]).toEqual([['live'], 'on', 1]);
});

for (const [what, cause, line] of [
  ['its page goes away', (own) => own.leave(), undefined],
  ['a window opens over it', () => { const over = document.createElement('div'); over.setAttribute('role', 'dialog'); over.setAttribute('data-state', 'open'); document.body.append(over); cleanUp.push(() => over.remove()); }, 'another window opened over it'],
  ['something lies over its bar', () => {
    for (const sign of document.querySelectorAll('[data-sign]')) Object.assign(sign, { getBoundingClientRect: () => ({ left: 10, top: 10, width: 10, height: 10 }) });
    Object.assign(page, { innerWidth: 100, innerHeight: 100 });
    put(document, 'elementFromPoint', () => document.querySelector('#box'));
  }, 'another window opened over it'],
  ['a kept recording begins to play', async () => {
    const { keptPlayer } = await import('../src/ui/lib/kept-player');
    cleanUp.push(() => keptPlayer.stop());
    keptPlayer.play('a-recording', 5);
  }, 'began to read a message aloud or play a recording'],
  ['the server says that the chat may use other things now', () => tell({ type: 'end', reason: 'changed' }), 'this chat may use other things now'],
  ['the connection to Lumen is lost', () => stream!.close(), undefined],
] satisfies [string, (own: Awaited<ReturnType<typeof chat>>) => unknown, string | undefined][]) {
  test(`the microphone closes when ${what}`, async () => {
    const own = await chat();
    await own.start();
    await cause(own);
    await eventually(() => mics().join() === 'ended');
    if (what === 'its page goes away') { await eventually(() => asked.some((item) => item.endsWith('/talk/stop'))); return; }
    // Where the talk still waits for its last answer.
    if (stream && what !== 'the connection to Lumen is lost') try { tell({ type: 'end', reason: 'stopped' }); } catch { /* It is over. */ }
    await eventually(() => phase() === 'over');
    if (line) expect(text('[data-talk]')).toContain(line);
    expect(document.querySelector('[data-locked]')).toBeNull();
  });
}

test('a denied microphone says so in the page, and no paid connection is opened', async () => {
  put(navigator, 'mediaDevices', { getUserMedia: async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); } });
  const { ask } = await chat();
  await ask();
  await eventually(() => button('Start talking')?.disabled === false);
  press('Start talking');
  await eventually(() => phase() === 'over');
  expect(text('[data-talk] [role=alert]').length).toBeGreaterThan(10);
  expect(asked.filter((item) => item.includes('/api/voice/live'))).toEqual([]);
});

test('Escape ends no talk, and closes what was asked before one', async () => {
  const { start, ask } = await chat();
  await ask();
  fire('keydown', document.querySelector('[data-talk]')! as never, { key: 'Escape' });
  await eventually(() => phase() === undefined);
  await start();
  fire('keydown', document.querySelector('[data-talk]')! as never, { key: 'Escape' });
  await rest(100);
  expect([phase(), mics()]).toEqual(['on', ['live']]);
});

test('without lookups the words wait for the message at the end, and closing does not lose them', async () => {
  agreed = false;
  const own = await chat();
  await own.start();
  tell({ type: 'heard', exchange: 0, text: 'Say hello.' }, { type: 'said', exchange: 0, text: 'Hello.' });
  await eventually(() => text('[data-talk-log]').includes('Hello.'));
  press('End');
  await eventually(() => phase() === 'over');
  expect([Boolean(document.querySelector('[data-working]')), document.querySelector('[data-talk-log]')]).toEqual([true, null]);
  press('Close');
  await eventually(() => phase() === undefined);
  expect(own.spokenIn(ID).windows).toMatchObject([{ mode: 'talk', state: { turns: [{ text: 'Say hello.' }, { text: 'Hello.' }] } }]);
});

test('after something was deleted for good, no answer of the talk stays on screen', async () => {
  const own = await chat();
  await own.start();
  tell({ type: 'heard', exchange: 0, text: 'When is it due?' }, { type: 'said', exchange: 0, text: 'On the ninth of May.' });
  await eventually(() => text('[data-talk-log]').includes('ninth of May'));
  own.forgetErasedSpoken([]);
  await eventually(() => !text('body').includes('ninth of May'));
  expect(text('[data-talk-log]')).toContain('When is it due?');
  tell({ type: 'unsaved', code: 'not_found' }, { type: 'end', reason: 'changed' });
  await eventually(() => phase() === 'over');
  expect(document.body.innerHTML).not.toContain('ninth of May');
});

test('what Gemini was given is one line, and the titles come only when it is opened', async () => {
  const own = await chat();
  await own.start();
  const record = (id: string, title: string) => ({ id, collectionId: 'default-notes', title, data: { title } });
  const room = { lookups: 2, mostLookups: 24, chars: 10, mostChars: 100 };
  const lookup = (id: number, records: ReturnType<typeof record>[], state = 'done') => tell({ type: 'lookup', room, lookup: { id, exchange: 0, kind: 'search', state, words: 'garden', records } } as never);
  tell({ type: 'heard', exchange: 0, text: 'What about the garden?' });
  lookup(1, [], 'running');
  await eventually(() => text('[data-talk-turn]').includes('Looking for'));
  expect(document.querySelector('[data-talk-given]')).toBeNull();
  lookup(1, [record('a', 'Garden project')]);
  await eventually(() => text('[data-talk-given] summary') === '1 record given to Gemini');
  // The same record in two look-ups is one record.
  lookup(2, [record('a', 'Garden project'), record('b', 'Garden tools')]);
  await eventually(() => text('[data-talk-given] summary') === '2 records given to Gemini');
  lookup(3, [], 'none');
  await eventually(() => text('[data-talk-turn]').includes('Nothing found'));
  expect([document.querySelectorAll('[data-talk-given]').length, document.querySelector('[data-talk-given]')!.hasAttribute('open')]).toEqual([1, false]);
  // Every title stands behind that line, and nowhere else.
  document.querySelector('[data-talk-given]')!.remove();
  expect(text('body')).not.toContain('Garden project');
});

test('a record opens beside the talk and never in a window of its own', async () => {
  const own = await chat();
  await own.start();
  own.seen.opens!.current!({ id: 'r', collectionId: 'default-notes', title: 'Garden project', data: { title: 'Garden project' } } as never);
  await eventually(() => Boolean(document.querySelector('[data-talk-record]')));
  expect([mics(), document.querySelector('[role=dialog]')]).toEqual([['live'], null]);
});

test('saved messages take the place of what was said, each once and in order', async () => {
  const { unsavedExchanges, unanswered, nearLimit } = await import('../src/ui/lib/talk-turns');
  const said = (exchange: number, question: string, answer: string) => [
    { id: exchange * 2, exchange, role: 'user' as const, text: question }, ...(answer ? [{ id: exchange * 2 + 1, exchange, role: 'model' as const, text: answer }] : []),
  ];
  const talk = { turns: [...said(0, 'A?', 'Yes.'), ...said(1, 'B?', ' Yes. And more.'), ...said(2, 'C?', '')], lookups: [] };
  const stored = (id: string, answer: string, provider = 'google') => ({ id, answer, provider });
  const left = (...all: ReturnType<typeof stored>[]) => unsavedExchanges(talk, all, new Set(['old'])).map(({ id }) => id);
  expect(left(stored('old', 'Yes.'))).toEqual([0, 1, 2]);
  expect(left(stored('old', 'Yes.'), stored('1', 'Yes.'))).toEqual([1, 2]);
  expect(left(stored('1', 'Yes.'), stored('2', 'Yes. And more.'))).toEqual([2]);
  expect(left(stored('1', 'Yes.', 'openai'))).toEqual([0, 1, 2]);
  // The one that could not be saved does not go for a later one that was.
  const other = { turns: [...said(0, 'A?', 'Yes. On Thursday.'), ...said(1, 'B?', 'Yes.'), ...said(2, 'C?', '')], lookups: [] };
  expect(unsavedExchanges(other, [stored('2', 'Yes.')], new Set()).map(({ id }) => id)).toEqual([0, 2]);
  expect([unanswered(other.turns), unanswered(said(0, 'A?', 'Yes.'))]).toEqual(['C?', '']);
  const room = { lookups: 3, mostLookups: 24, chars: 10, mostChars: 100 };
  expect([nearLimit(1_500, room), nearLimit(100, { ...room, lookups: 20 }), nearLimit(0, undefined)]).toEqual([{ time: false, lookups: false }, { time: true, lookups: true }, { time: false, lookups: false }]);
});

test('with the place in the chat switched off, a talk opens in its own window and the question box stays', async () => {
  const switches = SWITCHES as Record<Switch, boolean>;
  switches.talkInChat = false;
  cleanUp.push(() => { switches.talkInChat = true; });
  const { openKept, keptTalk } = await chat();
  const { IDLE_CALL } = await import('../src/ui/lib/voice-call');
  openKept(ID, keptTalk({ ...IDLE_CALL, turns: [{ id: 0, exchange: 0, role: 'user', text: 'Earlier.' }] }));
  await eventually(() => text('[role=dialog]').includes('Earlier.'));
  expect([phase(), document.querySelector('#box')!.hasAttribute('hidden'), mics(), asked.filter((item) => item.includes('/live'))]).toEqual([undefined, false, [], []]);
});
