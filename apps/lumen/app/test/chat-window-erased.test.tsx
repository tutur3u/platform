import { expect, test } from 'bun:test';
import type { ChatDetail, ChatStreamEvent, ChatTurn } from '../src/chat/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const SECRET = 'The zebrafinch costs 40.';
const thread = { id: '7f0c6f0e-0000-4000-8000-0000000000c1', title: '', pinned: false, scope: { kind: 'all' as const }, provider: null, model: null, createdAt: 1, updatedAt: 1 };
const detail: ChatDetail = { studio: [], usage: { requests: 0 } as ChatDetail['usage'], thread, turns: [] };
const turn: ChatTurn = { id: '7f0c6f0e-0000-4000-8000-0000000000c2', question: 'What does it cost?', answer: SECRET, provider: 'anthropic', model: 'fixture-large', sources: [], createdAt: 2,
  activity: { mode: 'standard', steps: [{ kind: 'answer', elapsedMs: 2 }] } };
const meta = { providers: [{ id: 'anthropic', label: 'Anthropic', defaultModel: 'fixture-large', ready: true, local: false, canAnswer: true, checking: false }] };
const settings = { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'fixture-large' } };
let emit!: (event: ChatStreamEvent) => void;
let sent: string[] = [];
/** The records that went with each question. */
let pages: ({ ids?: string[] } | undefined)[] = [];
let kept: { text: string; as?: string; heard?: string }[] = [];
/** Holds a question before it leaves. */
let held: Promise<void> | undefined;
/** Saving as something else waits for this, and then fails. */
let failing: Promise<void> | undefined;
/** What Lumen knows to be deleted for good, once a window that saves something has not heard of it. */
let missed: { stamp: string; records: string[]; chats: string[] } | undefined;
/** What is deleted for good is remembered, so each note that goes has an ID of its own. */
let noteId = 'saved-note';

const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') { await held; return Response.json(meta); }
  if (path === '/api/settings') { await held; return Response.json(settings); }
  if (path.startsWith('/api/chat-files/goes?')) return Response.json({ receivers: [], files: [], reads: false });
  if (path === '/api/mind/capture') {
    const body = JSON.parse(String(init!.body));
    if (body.as) kept.push(body);
    if (missed && body.heard !== undefined && body.heard !== missed.stamp) return Response.json({ error: 'quote_erased' }, { status: 409 });
    if (body.as && failing) { await failing; return Response.json({ error: 'internal' }, { status: 500 }); }
    const kind = body.as || body.text.startsWith('Note:') ? 'note' : 'ask';
    return Response.json({ kind, ...(kind === 'note' && { record: { id: noteId, collectionId: 'default-notes', title: '', data: { title: 'Kept' } } }) });
  }
  if (path === '/api/mind/status') return Response.json({ erased: missed });
  if (init?.method === 'DELETE' || path === '/api/records/delete') return Response.json({});
  if (path === '/api/chat' && init?.method === 'POST') return Response.json(thread);
  if (path === `/api/chat/${thread.id}`) return Response.json(detail);
  if (path === `/api/chat/${thread.id}/send`) {
    const body = JSON.parse(String(init!.body));
    sent.push(body.question); pages.push(body.page);
    const encoder = new TextEncoder();
    return new Response(new ReadableStream({ start(controller) {
      init!.signal!.addEventListener('abort', () => controller.error(new DOMException('Stopped', 'AbortError')));
      emit = (event) => { controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); if (event.type === 'done') controller.close(); };
    } }));
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
});

interface Tools {
  press: (name: string) => void;
  /** Whether that button can be pressed. */
  free: (name: string) => boolean;
  ask: (question: string) => Promise<void>;
  /** The latest question in the window, its words and its buttons. */
  latest: () => string;
  box: () => string;
  other: () => void;
  /** Back to the chat that was open first. */
  back: () => void;
  erase: (record?: string) => Promise<void>;
  /** Asks about two files that are in Library already. */
  askAbout: (question: string) => Promise<void>;
  /** The names of the files that wait in the box. */
  boxFiles: () => string[];
  /** Sends what is in the box, once it may be sent. */
  send: () => Promise<void>;
}

/** The small window with one answer that repeats a record, and Reply pressed on it. */
async function replying(run: (tools: Tools) => Promise<void>) {
  const [{ createRoot }, query, router, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble, { showChat }, { forgetErased }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'), import('../src/ui/window-chat'), import('../src/ui/lib/forget-erased'),
  ]);
  sent = []; pages = []; kept = []; held = failing = missed = undefined; detail.turns = [];
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], []);
  client.setQueryData(['meta'], meta);
  client.setQueryData(['settings'], settings);
  const root = router.createRootRoute({ component: CaptureBubble });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  const tools: Tools = {
    press: (name) => {
      const button = [...element.querySelectorAll('button')].filter((each) => each.getAttribute('aria-label') === name || each.textContent === name).at(-1);
      if (!button) throw new Error(`no button ${name}`);
      button.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
    },
    free: (name) => [...element.querySelectorAll('button')].some((each) => each.textContent === name && !each.hasAttribute('disabled')),
    ask: async (question) => {
      bubble.setBubbleDraft(question);
      await rest();
      element.querySelector('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true }));
    },
    latest: () => [...element.querySelectorAll('.chat-turn')].at(-1)?.textContent ?? '',
    box: () => bubble.bubbleDraft(),
    other: () => showChat('7f0c6f0e-0000-4000-8000-0000000000c9'),
    back: () => showChat(thread.id),
    erase: (record = 'gone') => forgetErased(client, { stamp: crypto.randomUUID(), records: [record], chats: [] }),
    askAbout: async (question) => {
      bubble.setBubbleFiles(['gone', 'other'].map((record) => ({ id: record, name: `${record}.pdf`, kind: 'pdf', bytes: 5, record })));
      bubble.setBubbleDraft(question);
      await tools.send();
    },
    send: async () => {
      await eventually(() => element.querySelector('button.chat-submit')?.hasAttribute('disabled') === false);
      await tools.ask(bubble.bubbleDraft());
    },
    boxFiles: () => bubble.bubbleFiles().map(({ name }) => name),
  };
  try {
    bubble.openBubble();
    await eventually(() => Boolean(element.querySelector('.chat-window')));
    await tools.ask('What does it cost?');
    await eventually(() => sent.length === 1);
    detail.turns = [turn];
    emit({ type: 'done', detail });
    await eventually(() => Boolean(element.querySelector(`[data-chat-turn="${turn.id}"]`)) && !element.querySelector('.chat-turn-pending'));
    tools.press('Reply');
    await eventually(() => Boolean(element.querySelector('.chat-window-write .chat-context')?.textContent?.includes(SECRET)));
    await run(tools);
  } finally {
    held = failing = missed = undefined;
    bubble.setBubbleFiles([]);
    app.unmount();
    await rest();
    await clearWindow(thread.id);
    client.clear();
  }
}

/** Deletes a record while the reply still waits to leave. */
async function eraseBeforeItLeaves({ ask, erase, latest }: Tools) {
  let go!: () => void;
  held = new Promise((resolve) => { go = resolve; });
  await ask('Why so much?');
  await eventually(() => latest().includes(SECRET) && latest().includes('Why so much?'));
  expect(sent.length).toBe(1);
  const erased = erase();
  go();
  held = undefined;
  await erased;
  await eventually(() => latest().includes('Try again'));
  await rest(100);
  expect(sent.length).toBe(1);
  expect(latest()).toContain('Why so much?');
  expect(latest()).not.toContain(SECRET);
}

/** Deletes a record while the reply is being answered. */
async function eraseWhileAnswered({ ask, erase, latest, free }: Tools) {
  await ask('Why so much?');
  await eventually(() => sent.length === 2);
  expect(sent[1]).toBe(`> ${SECRET}\n\nWhy so much?`);
  emit({ type: 'delta', text: 'Because the zebrafinch' });
  await eventually(() => latest().includes('Because the zebrafinch'));
  await erase();
  // Lumen was answering already, so the chat says why that ended.
  await eventually(() => latest().includes('Ask again') && free('Ask again'));
  expect(latest()).toContain('A record was deleted for good meanwhile, so this reply was ended.');
  expect(latest()).toContain('Why so much?');
  expect(latest()).not.toContain('zebrafinch');
}

for (const [when, erase, before] of [['before the reply leaves', eraseBeforeItLeaves, 1], ['while the reply is answered', eraseWhileAnswered, 2]] as const) {
  test(`deleted for good ${when}: the quote goes, and trying again sends only the person's words`, () => replying(async (tools) => {
    await erase(tools);
    tools.press(before === 1 ? 'Try again' : 'Ask again');
    await eventually(() => sent.length === before + 1);
    expect(sent.at(-1)).toBe('Why so much?');
  }), 60_000);

  test(`deleted for good ${when}: saving it instead keeps only the person's words`, () => replying(async (tools) => {
    await erase(tools);
    tools.press('Save it instead');
    await eventually(() => kept.length === 1);
    expect(kept[0]).toMatchObject({ text: 'Why so much?', as: 'note' });
    expect(sent.length).toBe(before);
  }), 60_000);
}

test('a reply that waits while another chat is opened comes back into the box without its quote', () => replying(async ({ ask, erase, other, box }) => {
  let go!: () => void;
  held = new Promise((resolve) => { go = resolve; });
  await ask('Why so much?');
  await rest(100);
  other();
  const erased = erase();
  go();
  held = undefined;
  await erased;
  await eventually(() => box() === 'Why so much?');
  expect(sent.length).toBe(1);
}), 60_000);

test('a stopped reply goes into the box of another chat as the person wrote it', () => replying(async ({ ask, press, latest, other, box }) => {
  let go!: () => void;
  held = new Promise((resolve) => { go = resolve; });
  await ask('Why so much?');
  await rest(100);
  press('Stop');
  await eventually(() => latest().includes('Try again'));
  other();
  expect(box()).toBe('Why so much?');
  go();
}), 60_000);

test('a note that is asked instead does not leave once its record is deleted for good', () => replying(async ({ ask, press, latest, erase, box }) => {
  press('Cancel reply');
  await rest();
  await ask('Note: the zebrafinch costs 40');
  await eventually(() => latest().includes('Ask it instead'));
  let go!: () => void;
  held = new Promise((resolve) => { go = resolve; });
  press('Ask it instead');
  await rest(150);
  expect(latest()).toContain('Note: the zebrafinch');
  const erased = erase('saved-note');
  go();
  held = undefined;
  await erased;
  await rest(200);
  expect(sent.length).toBe(1);
  expect(latest()).not.toContain('Note:');
  expect(box()).toBe('');
}), 60_000);

test('a question stopped by a deletion while another chat is open comes back into the box', () => replying(async ({ ask, erase, other, box }) => {
  await ask('Why so much?');
  await eventually(() => sent.length === 2);
  other();
  await rest(50);
  await erase();
  await eventually(() => box() === 'Why so much?');
}), 60_000);

test('a question about a file that waits to leave stops when the file is deleted for good, and goes on only with the others', () => replying(async ({ press, askAbout, erase, latest, send, boxFiles }) => {
  press('Cancel reply');
  let go!: () => void;
  await askAbout('Which is cheaper?');
  await eventually(() => sent.length === 2);
  expect(pages[1]).toEqual({ kind: 'files', ids: ['gone', 'other'] } as never);
  press('Stop');
  await eventually(() => latest().includes('Check and send again'));
  held = new Promise((resolve) => { go = resolve; });
  // Nothing goes out again before the person sees who gets it: the question waits in the box.
  press('Check and send again');
  await rest(150);
  expect(boxFiles()).toEqual(['gone.pdf', 'other.pdf']);
  await send();
  await rest(100);
  expect(sent.length).toBe(2);
  expect(latest()).toContain('gone.pdf');
  const erased = erase();
  go();
  held = undefined;
  await erased;
  await eventually(() => latest().includes('Check and send again'));
  await rest(100);
  expect(sent.length).toBe(2);
  expect(latest()).toContain('other.pdf');
  expect(latest()).not.toContain('gone.pdf');
  press('Check and send again');
  await rest(100);
  expect(sent.length).toBe(2);
  await send();
  await eventually(() => sent.length === 3);
  expect(pages[2]).toEqual({ kind: 'files', ids: ['other'] } as never);
}), 60_000);

test('a file deleted for good while its question is answered in another chat does not come back into the box', () => replying(async ({ press, askAbout, erase, other, box, boxFiles }) => {
  press('Cancel reply');
  await askAbout('Which is cheaper?');
  await eventually(() => sent.length === 2);
  expect(boxFiles()).toEqual([]);
  other();
  await rest(50);
  await erase();
  await eventually(() => box() === 'Which is cheaper?');
  expect(boxFiles()).toEqual(['other.pdf']);
}), 60_000);

test('a question that failed leaves with its deleted file, from the window and from its chat', () => replying(async ({ press, askAbout, erase, latest, other, box, boxFiles }) => {
  press('Cancel reply');
  await askAbout('Which is cheaper?');
  await eventually(() => sent.length === 2);
  press('Stop');
  await eventually(() => latest().includes('Check and send again'));
  await rest(100);
  await erase();
  await eventually(() => !latest().includes('Which is cheaper?'));
  expect(latest()).not.toContain('gone.pdf');
  other();
  expect({ words: box(), files: boxFiles() }).toEqual({ words: '', files: [] });
}), 60_000);

test('a question with files that was stopped still has them after another chat was open', () => replying(async ({ press, askAbout, latest, other, back, box, boxFiles }) => {
  press('Cancel reply');
  await askAbout('Which is cheaper?');
  await eventually(() => sent.length === 2);
  press('Stop');
  await eventually(() => latest().includes('Check and send again'));
  await rest(100);
  other();
  await rest(100);
  back();
  await eventually(() => latest().includes('Check and send again'));
  expect(latest()).not.toContain('Save it instead');
  press('Check and send again');
  await rest(100);
  expect({ words: box(), files: boxFiles(), sent: sent.length }).toEqual({ words: 'Which is cheaper?', files: ['gone.pdf', 'other.pdf'], sent: 2 });
}), 60_000);

test('a first question that fails while another chat is open comes back into the box with its files', () => replying(async ({ press, askAbout, other, box, boxFiles }) => {
  press('Cancel reply');
  detail.turns = [];
  await askAbout('Which is cheaper?');
  await eventually(() => sent.length === 2);
  other();
  await rest(50);
  emit({ type: 'error', code: 'internal' } as never);
  await eventually(() => box() === 'Which is cheaper?');
  expect(boxFiles()).toEqual(['gone.pdf', 'other.pdf']);
}), 60_000);

test('a note that was asked, stopped and tried again leaves nothing in its chat once its record is deleted for good', () => replying(async ({ ask, press, latest, erase }) => {
  const { chatSession } = await import('../src/ui/components/conversation-session');
  noteId = 'tried-note';
  press('Cancel reply');
  await rest();
  await ask('Note: the zebrafinch costs 40');
  await eventually(() => latest().includes('Ask it instead'));
  press('Ask it instead');
  await eventually(() => sent.length === 2);
  press('Stop');
  await eventually(() => latest().includes('Try again'));
  await rest(100);
  press('Try again');
  await eventually(() => sent.length === 3);
  await erase('tried-note');
  await rest(200);
  expect(chatSession(thread.id).words()).not.toContain('Note:');
  expect(latest()).not.toContain('Note:');
}), 60_000);

for (const away of [true, false]) test(`a question tried again and stopped by a deletion is kept once, ${away ? 'in the box when another chat is open' : 'in its chat when that is open'}`, () => replying(async ({ ask, press, latest, erase, other, box }) => {
  const { chatSession } = await import('../src/ui/components/conversation-session');
  await ask('Why so much?');
  await eventually(() => sent.length === 2);
  press('Stop');
  await eventually(() => latest().includes('Try again'));
  await rest(100);
  press('Try again');
  await eventually(() => sent.length === 3);
  if (away) other();
  await rest(50);
  await erase();
  await rest(200);
  expect(box()).toBe(away ? 'Why so much?' : '');
  expect(chatSession(thread.id).words()).toBe(away ? '' : 'Why so much?');
  if (!away) expect(latest().split('Why so much?').length).toBe(2);
}), 60_000);

/** Asks a saved note instead and stops the answer. */
async function noteStopped({ ask, press, latest }: Tools, id: string) {
  noteId = id;
  press('Cancel reply');
  await rest();
  await ask('Note: the zebrafinch costs 40');
  await eventually(() => latest().includes('Ask it instead'));
  press('Ask it instead');
  await eventually(() => sent.length === 2);
  press('Stop');
  await eventually(() => latest().includes('Try again'));
  await rest(100);
}

test('a note that was asked and stopped is still known as its record after another chat was open', () => replying(async (tools) => {
  const { press, latest, erase, other, back, box } = tools;
  await noteStopped(tools, 'note-seen-again');
  other();
  await rest(100);
  back();
  await eventually(() => latest().includes('Try again'));
  let go!: () => void;
  held = new Promise((resolve) => { go = resolve; });
  press('Try again');
  await rest(150);
  expect(latest()).toContain('Note:');
  const erased = erase('note-seen-again');
  go();
  held = undefined;
  await erased;
  await rest(200);
  expect(sent.length).toBe(2);
  expect(latest()).not.toContain('Note:');
  expect(box()).toBe('');
}), 60_000);

for (const [name, id, button] of [['a question kept as a note', 'note-kept', 'Save it instead'], ['a note made a task', 'note-task', 'Make it a task']] as const) {
  test(`${name} does not come back into the box when saving fails after its record is deleted for good`, () => replying(async (tools) => {
    const { ask, press, latest, erase, box } = tools;
    if (button === 'Save it instead') await noteStopped(tools, id);
    else {
      noteId = id;
      press('Cancel reply');
      await rest();
      await ask('Note: the zebrafinch costs 40');
      await eventually(() => latest().includes(button));
    }
    let fail!: () => void;
    failing = new Promise((resolve) => { fail = resolve; });
    press(button);
    await eventually(() => kept.length === 1);
    await erase(id);
    fail();
    await rest(200);
    expect(box()).toBe('');
    expect(latest()).not.toContain('Note:');
  }), 60_000);
}

test('a quote is not saved when its record was deleted for good and this window has not heard of it', () => replying(async ({ ask, press, latest }) => {
  await ask('Why so much?');
  await eventually(() => sent.length === 2);
  press('Stop');
  await eventually(() => latest().includes('Try again'));
  expect(latest()).toContain(SECRET);
  missed = { stamp: crypto.randomUUID(), records: ['gone'], chats: [] };
  press('Save it instead');
  await eventually(() => latest().includes('was not saved'));
  expect(kept).toEqual([{ text: `> ${SECRET}\n\nWhy so much?`, as: 'note', heard: expect.any(String) }]);
  // Only the person's words are left, and they can be saved now.
  expect(latest()).toContain('Why so much?');
  expect(latest()).not.toContain(SECRET);
  press('Save it instead');
  await eventually(() => kept.length === 2);
  expect(kept[1]).toEqual({ text: 'Why so much?', as: 'note', heard: missed.stamp });
}), 60_000);

test('words that were a record are not saved again after it was deleted for good in a window this one has not heard of', () => replying(async ({ ask, press, latest, box }) => {
  noteId = 'note-missed';
  press('Cancel reply');
  await rest();
  await ask('Note: the zebrafinch costs 40');
  await eventually(() => latest().includes('Make it a task'));
  // One's own words need no check.
  expect(kept).toEqual([]);
  missed = { stamp: crypto.randomUUID(), records: [noteId], chats: [] };
  press('Make it a task');
  await eventually(() => kept.length === 1 && !latest().includes('Note:'));
  await rest(100);
  expect(kept[0]!.heard).toEqual(expect.any(String));
  expect(kept.length).toBe(1);
  expect(box()).toBe('');
}), 60_000);

test('words added to a question come back into the box with it when it fails while another chat is open', () => replying(async ({ press, ask, other, box }) => {
  press('Cancel reply');
  detail.turns = [];
  await ask('Which is cheaper?');
  await eventually(() => sent.length === 2);
  await rest(100);
  await ask('Only the blue ones');
  await eventually(() => sent.length === 3);
  other();
  await rest(50);
  emit({ type: 'error', code: 'internal' } as never);
  await eventually(() => box() !== '');
  expect(box()).toBe('Which is cheaper?\n\nOnly the blue ones');
}), 60_000);
