import { afterEach, beforeEach, expect, test } from 'bun:test';
import { type DictationState, Dictation } from '../src/ui/dictation';
import type { CallState } from '../src/ui/lib/voice-call';
import type { Said } from '../src/ui/dictation';
import type { Clip } from '../src/ui/lib/voice-recording';
import type { TakeHooks } from '../src/ui/lib/voice-take';
import { browserPage, eventually, rest } from './browser-page';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

const page = browserPage(async () => Response.json({ supported: true, models: [], job: { state: 'idle' }, providers: [] }));
const MODEL = 'cohere-transcribe-2-nano';
const clip: Clip = { audio: new Blob(['x']), mime: 'audio/wav', seconds: 2 };
const said = { seconds: 2, take: { text: '', written: 0, drop() {}, keep: async () => undefined } } as unknown as Said;
const talk = (text?: string): { mode: 'talk'; state: CallState; text?: string } => ({ mode: 'talk', text, state: {
  phase: 'ended', muted: false, speaking: false, away: false, records: false, lookups: [], saves: false, saved: 0, reason: 'stopped',
  turns: [{ id: 0, exchange: 0, role: 'user', text: 'When is the garden project due?' }, { id: 1, exchange: 0, role: 'model', text: 'On Thursday, says your record.' }],
} });
const load = async () => ({ ...await import('../src/ui/spoken'), ...await import('../src/ui/components/conversation-session') });
let used: string[];
const cleanUp: (() => void | Promise<void>)[] = [];
beforeEach(async () => {
  used = [];
  // Another test file can leave a draft in the chats that all files share.
  const { draftedChat, heldSession } = await load();
  for (let left = draftedChat(); left; left = draftedChat()) heldSession(left.id)!.drop();
});
afterEach(async () => {
  for (const end of cleanUp.splice(0)) await end();
  const { dropSpoken, heldSession, clearUnsent } = await load();
  for (const id of ['', ...used]) { dropSpoken(id); heldSession(id)?.drop(); }
  clearUnsent();
});
const chat = () => { const id = `chat-${crypto.randomUUID()}`; used.push(id); return id; };

/** A dictation in a chat, with a microphone and a model that this test works by hand. */
async function speak(id: string) {
  const { dictate } = await load();
  let hooks!: TakeHooks;
  const seen = { microphone: 'open', write: (_text: string) => {}, fail: (_error: unknown) => {} };
  const dictation = new Dictation((options) => {
    hooks = options;
    return { stop: () => { seen.microphone = 'closed'; options.onClip(said); }, discard: () => { seen.microphone = 'closed'; } };
  }, () => new Promise((resolve, reject) => { seen.write = resolve; seen.fail = reject; }));
  dictate(id, MODEL, dictation);
  hooks.onStart();
  return { dictation, seen, state: (): DictationState['name'] | undefined => dictation.current()?.name };
}
const leaves = () => { const event = new (page as unknown as { Event: typeof Event }).Event('beforeunload', { cancelable: true }); page.dispatchEvent(event as never); return event.defaultPrevented; };

test('leaving a chat closes the microphone, and the words go into the message of that chat', async () => {
  const { showSpoken, chatSession, spokenChat } = await load();
  const [first, second] = [chat(), chat()];
  chatSession(first).compose((state) => ({ ...state, draft: { text: 'Note:' } }));
  const leave = showSpoken(first, () => {});
  const one = await speak(first);
  leave();
  expect([one.seen.microphone, one.state(), spokenChat(), leaves()]).toEqual(['closed', 'writing', first, true]);
  // Another chat is open and dictates too before the first is written down.
  const two = await speak(second);
  one.seen.write('Hạnh comes at three.');
  await rest(5);
  expect(chatSession(first).read().composer.draft.text).toBe('Note: Hạnh comes at three.');
  expect(chatSession(second).read().composer.draft.text).toBe('');
  expect(two.state()).toBe('recording');
  two.dictation.discard();
  expect([spokenChat(), leaves()]).toEqual([undefined, false]);
});

test('a recording that failed waits in its chat', async () => {
  const { showSpoken, spokenIn } = await load();
  const id = chat();
  const leave = showSpoken(id, () => {});
  const item = await speak(id);
  leave();
  item.seen.fail(new Error('no'));
  await rest(5);
  expect([item.state(), item.dictation.kept, spokenIn(id).dictations]).toEqual(['failed', true, [item.dictation]]);
});

test('nothing that was said is cut: much goes along as a file, and little stands in the box, which says it is too long', async () => {
  const { chatSession } = await load();
  const long = Array.from({ length: 900 }, (_, index) => `Sentence ${index}.`).join(' ');
  for (const [text, before] of [[long, 'My notes:'], ['Longer than that.', 'a'.repeat(1_995)]] as const) {
    const id = chat();
    chatSession(id).compose((state) => ({ ...state, draft: { text: before } }));
    const item = await speak(id);
    item.dictation.stop();
    item.seen.write(text);
    await rest(5);
    const { draft } = chatSession(id).read().composer;
    expect(item.state()).toBeUndefined();
    if (text === long) {
      expect([draft.text, draft.files?.length, await draft.files![0]!.file!.text()]).toEqual([before, 1, long]);
    } else expect([draft.text, draft.files]).toEqual([`${before} ${text}`, undefined]);
  }
});

test('what was dropped by a slip comes back, and is deleted when nobody wants it', async () => {
  const { dictate, recall, chatSession, forgetSpoken } = await load();
  const id = chat();
  const item = await speak(id);
  const clip = item.dictation.setAside();
  expect([clip, item.state(), item.seen.microphone]).toEqual([said, undefined, 'closed']);
  let write!: (text: string) => void;
  expect(recall(id, MODEL, clip!, new Dictation(undefined, () => new Promise((resolve) => { write = resolve; })))).toBe(true);
  write('Back again.');
  await rest(5);
  expect(chatSession(id).read().composer.draft.text).toBe('Back again.');
  forgetSpoken(id);
  expect(recall(id, MODEL, clip!)).toBe(false);
  dictate(id, MODEL, new Dictation(() => { throw new Error('No microphone expected'); }));
});

test('the question box takes no keyboard while somebody speaks, and does again in the next chat', async () => {
  const { showSpoken, speaking } = await load();
  const [first, second] = [chat(), chat()];
  expect(speaking()).toBe(false);
  const leave = showSpoken(first, () => {});
  const item = await speak(first);
  expect(speaking()).toBe(true);
  item.dictation.stop();
  expect([item.state(), speaking()]).toEqual(['writing', true]);
  // The first chat goes on writing by itself. In this one the person can type at once.
  leave();
  const back = showSpoken(second, () => {});
  expect([item.state(), speaking()]).toEqual(['writing', false]);
  back();
  item.seen.fail(new Error('no'));
  await rest(5);
  expect([item.state(), speaking()]).toEqual(['failed', false]);
  const other = await speak(second);
  expect(speaking()).toBe(true);
  other.dictation.discard();
  expect(speaking()).toBe(false);
});

test('left before anything was said, nothing stays', async () => {
  const { dictate, showSpoken, spokenIn } = await load();
  const id = chat();
  let closed = 0;
  const leave = showSpoken(id, () => {});
  dictate(id, MODEL, new Dictation(() => ({ stop() {}, discard: () => { closed += 1; } })));
  leave();
  expect([closed, spokenIn(id).dictations.length]).toEqual([1, 0]);
});

for (const when of ['before', 'after'] as const) {
  test(`a new chat that was never sent hands its words to the next new one, written down ${when} that opens`, async () => {
    const { showSpoken, carrySpoken, takeSpoken, chatSession, spokenChat, spokenIn } = await load();
    const [first, next] = [chat(), chat()];
    const leave = showSpoken(first, () => {});
    const item = await speak(first);
    leave();
    carrySpoken(first);
    expect([spokenIn(first).dictations.length, spokenChat(), leaves()]).toEqual([0, '', true]);
    const write = async () => { item.seen.write('Hạnh comes at three.'); await rest(5); };
    if (when === 'before') { await write(); expect(spokenChat()).toBe(''); }
    takeSpoken(next);
    if (when === 'after') await write();
    expect(chatSession(next).read().composer.draft.text).toBe('Hạnh comes at three.');
    expect(chatSession(first).read().composer.draft.text).toBe('');
    expect(spokenChat()).toBeUndefined();
  });
}

test('a new chat left unsent hands on its whole text, its files and what was said in it', async () => {
  const { showSpoken, carrySpoken, takeSpoken, chatSession, keepSpoken, spokenIn, keepUnsent, unsentWords, unsentFiles, clearUnsent } = await load();
  const { unsentMessage } = await import('../src/ui/lib/unsent');
  const [first, next] = [chat(), chat()];
  const file = { id: 'f', name: 'Lease.txt', file: new File(['rent'], 'Lease.txt') };
  const long = 'word '.repeat(900).trim();
  const left = chatSession(first, long, [file]);
  const leave = showSpoken(first, () => {});
  keepSpoken(first, talk());
  leave();
  // As the page of a new chat does when it goes away.
  keepUnsent(left.words(), left.files());
  left.drop();
  carrySpoken(first);
  expect(unsentMessage()).toEqual({ why: 'typing', at: 'chat' });
  const { draft } = chatSession(next, unsentWords(), unsentFiles()).read().composer;
  clearUnsent();
  takeSpoken(next);
  expect([draft.text, draft.files, spokenIn(next).windows.length, spokenIn('').windows.length]).toEqual([long, [file], 1, 0]);
  expect(unsentMessage()).toMatchObject({ why: 'typing', thread: next });
});

test('an update waits for it and leads to its chat', async () => {
  const { keepSpoken, dropSpoken } = await load();
  const { unsentMessage } = await import('../src/ui/lib/unsent');
  const id = chat();
  keepSpoken(id, talk());
  expect(unsentMessage()).toEqual({ why: 'typing', at: 'chat', thread: id });
  dropSpoken(id);
  keepSpoken('', talk());
  expect(unsentMessage()).toEqual({ why: 'typing', at: 'chat' });
  dropSpoken('');
  expect(unsentMessage()).toBeUndefined();
});

test('a deleted chat takes everything said in it along, and a deleted record the answers of a talk', async () => {
  const { keepSpoken, forgetErasedSpoken, spokenIn, spokenWords, chatSession } = await load();
  const [gone, stays] = [chat(), chat()];
  const item = await speak(gone);
  item.dictation.stop();
  keepSpoken(gone, talk());
  keepSpoken(stays, talk('You: When?\nGemini: On Thursday, says your record.'));
  keepSpoken(stays, { mode: 'dictate', engine: 'cloud', clip });
  forgetErasedSpoken([gone]);
  item.seen.write('Too late.');
  await rest(5);
  expect([spokenIn(gone).windows.length, spokenIn(gone).dictations.length, chatSession(gone).read().composer.draft.text]).toEqual([0, 0, '']);
  expect(spokenIn(stays).windows.length).toBe(2);
  expect(JSON.stringify(spokenIn(stays).windows)).not.toContain('Thursday');
  expect(spokenWords(stays)).toBe('When is the garden project due?');
});

test('a closed talk waits for nothing, and Undo brings it back to where its chat is now', async () => {
  const { closeTalk, showSpoken, carrySpoken, spokenIn, spokenChat, spokenWords, rows } = await load();
  const id = chat();
  const shown: unknown[] = [];
  showSpoken(id, (item) => shown.push(item));
  const first = closeTalk(id, talk('You: When?'));
  expect([rows(spokenIn(id)), spokenChat(), spokenWords(id), leaves()]).toEqual([[], undefined, '', false]);
  first.undo(true);
  expect(shown).toMatchObject([{ mode: 'talk', text: 'You: When?' }]);
  // Its Undo is over: a late press or the end of the message changes nothing.
  first.undo(true); first.forget();
  expect([shown.length, spokenIn(id).windows.length]).toEqual([1, 0]);
  // Another window is open: it waits as a row.
  closeTalk(id, talk()).undo(false);
  expect([shown.length, rows(spokenIn(id)).length, spokenChat()]).toEqual([1, 1, id]);
  // The message went away without Undo.
  const second = closeTalk(id, talk());
  second.forget(); second.undo(true);
  expect(spokenIn(id).windows.length).toBe(1);
  // A new chat that went away unsent handed it on.
  const third = closeTalk(id, talk());
  carrySpoken(id);
  third.undo(true);
  expect([spokenIn(id).windows.length, rows(spokenIn('')).length]).toEqual([0, 2]);
});

test('Undo brings back nothing that was deleted in the meantime', async () => {
  const { closeTalk, forgetErasedSpoken, spokenIn } = await load();
  const [gone, stays] = [chat(), chat()];
  const [one, two] = [closeTalk(gone, talk()), closeTalk(stays, talk('You: When?\nGemini: On Thursday, says your record.'))];
  forgetErasedSpoken([gone]);
  one.undo(true); two.undo(true);
  expect(spokenIn(gone).windows).toEqual([]);
  expect(spokenIn(stays).windows).toMatchObject([{ mode: 'talk', state: { turns: [{ role: 'user' }] } }]);
  expect(JSON.stringify(spokenIn(stays).windows)).not.toContain('Thursday');
});

test('a chat deleted while its window is open gets nothing back, and its words are said once', async () => {
  const { keepSpoken, closeTalk, forgetSpoken, forgetErasedSpoken, spokenIn, spokenChat } = await load();
  const [open, erased] = [chat(), chat()];
  const late: string[] = [];
  forgetSpoken(open, (words) => late.push(words));
  // Its window goes away only now.
  keepSpoken(open, talk());
  keepSpoken(open, { mode: 'dictate', engine: 'cloud', clip });
  closeTalk(open, talk()).undo(true);
  expect(late).toEqual(['When is the garden project due?', 'When is the garden project due?']);
  // With a record deleted for good, not even the words. Nothing waited there before.
  forgetErasedSpoken([erased]);
  keepSpoken(erased, talk());
  expect([spokenIn(open), spokenIn(erased)]).toEqual([{ dictations: [], windows: [] }, { dictations: [], windows: [] }]);
  expect([spokenChat(), leaves()]).toEqual([undefined, false]);
});

test('of a talk only the words and its ending are kept, whatever else it held', async () => {
  const { keptTalk } = await load();
  const { state } = talk();
  const more = { ...state, endsAt: 5, cost: 0.01, lookups: [{ id: 1, exchange: 0, kind: 'search', state: 'done', words: 'Garden project' }] } as unknown as CallState;
  const item = keptTalk(more, 'You: When?');
  expect(item).toMatchObject({ mode: 'talk', text: 'You: When?', state: { phase: 'ended', turns: state.turns, reason: 'stopped' } });
  expect(JSON.stringify(item)).not.toContain('Garden project');
});

test('no microphone opens for a deleted chat, while its page still shows', async () => {
  const { dictate, forgetSpoken, forgetErasedSpoken } = await load();
  const [removed, erased, there] = [chat(), chat(), chat()];
  forgetSpoken(removed);
  forgetErasedSpoken([erased]);
  const opened: string[] = [];
  for (const id of [removed, erased, there]) dictate(id, MODEL, new Dictation(() => { opened.push(id); return { stop() {}, discard() {} }; }));
  expect(opened).toEqual([there]);
});

/** The bar and the controls of one chat, as the chat page shows them. */
async function open(id: string) {
  const [{ createRoot }, query, { VoiceControls }, { DictationBar }, { I18nProvider }, router] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/voice-controls'),
    import('../src/ui/components/dictation-bar'), import('../src/ui/i18n'), import('@tanstack/react-router'),
  ]);
  for (const [name, value] of Object.entries({ NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 }, CustomEvent: (page as unknown as Record<string, unknown>).CustomEvent })) {
    const found = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    cleanUp.push(() => { if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name); });
  }
  const added: string[] = [];
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = createRoot(page.document.getElementById('root') as unknown as Element);
  const Chat = () => <><DictationBar chat={id} /><VoiceControls threadId={id} review={false} room={2_000} disabled={false} onText={(text) => added.push(text)} /></>;
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: Chat }), history: router.createMemoryHistory(), origin: 'http://localhost' });
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes} /></query.QueryClientProvider></I18nProvider>);
  let there = true;
  const leave = async () => { if (!there) return; there = false; app.unmount(); await rest(); client.clear(); };
  cleanUp.unshift(leave);
  await rest(50);
  return { added, leave };
}
const row = () => page.document.querySelector('[data-kept]');
const press = (name: string, within: ParentNode = page.document as unknown as ParentNode) => {
  const button = [...within.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent) === name);
  if (!button) throw new Error(`no button ${name}`);
  button.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
};
const box = () => page.document.querySelector('[role=dialog] textarea');

test('a talk waits above the message, opens again, and is there after leaving once more', async () => {
  const { keepSpoken, spokenIn } = await load();
  const id = chat();
  keepSpoken(id, talk('You: When?'));
  const first = await open(id);
  // No window by itself.
  expect([page.document.querySelector('[role=dialog]'), /not in the message yet/.test(row()!.textContent!)]).toEqual([null, true]);
  press('Open', row() as unknown as ParentNode);
  await eventually(() => Boolean(box()));
  expect(row()).toBeNull();
  await first.leave();
  expect(spokenIn(id).windows).toMatchObject([{ mode: 'talk', text: 'You: When?' }]);

  const second = await open(id);
  press('Open', row() as unknown as ParentNode);
  await eventually(() => Boolean(box()));
  press('Add to message');
  await rest(50);
  expect(second.added).toEqual(['You: When?']);
  expect(spokenIn(id).windows).toEqual([]);
});

test('discarding it drops it at once', async () => {
  const { keepSpoken, spokenIn } = await load();
  const id = chat();
  keepSpoken(id, { mode: 'dictate', engine: 'cloud', clip });
  await open(id);
  press('Discard', row() as unknown as ParentNode);
  await rest(50);
  expect([spokenIn(id).windows, row()]).toEqual([[], null]);
});

/** Opens what waits, as a person does. */
async function openWaiting(id: string, item: Parameters<Awaited<ReturnType<typeof load>>['keepSpoken']>[1]) {
  (await load()).keepSpoken(id, item);
  const shown = await open(id);
  press('Open', row() as unknown as ParentNode);
  await eventually(() => Boolean(page.document.querySelector('[role=dialog]')));
  return shown;
}
for (const [what, item] of [['a talk', talk()], ['a recording for Google', { mode: 'dictate', engine: 'cloud', clip }]] as const) {
  test(`${what}: closing the page asks while it is open, and nothing is kept when its chat is deleted under it`, async () => {
    const { forgetSpoken, spokenIn, spokenChat } = await load();
    const id = chat();
    const shown = await openWaiting(id, item);
    expect([spokenIn(id).windows.length, leaves()]).toEqual([0, true]);
    forgetSpoken(id);
    await shown.leave();
    expect([spokenIn(id).windows.length, spokenChat(), leaves()]).toEqual([0, undefined, false]);
  });
}

test('a record deleted for good while a talk is open takes the answers out of its window and out of what is kept', async () => {
  const { forgetErasedSpoken, spokenIn } = await load();
  const changed = 'You: When?\nGemini: On Thursday, says your record.';
  const [here, left] = [chat(), chat()];
  const shown = await openWaiting(here, talk(changed));
  forgetErasedSpoken([]);
  await rest(50);
  press('Add to message');
  expect(shown.added).toEqual(['You: When is the garden project due?']);
  await shown.leave();
  const next = await openWaiting(left, talk(changed));
  forgetErasedSpoken([]);
  await next.leave();
  expect(spokenIn(left).windows).toMatchObject([{ text: undefined, state: { turns: [{ role: 'user' }] } }]);
  expect(JSON.stringify(spokenIn(left).windows)).not.toContain('Thursday');
});

test('a recording says whether it can have reached Google', async () => {
  const id = chat();
  const shown = await openWaiting(id, { mode: 'dictate', engine: 'cloud', clip });
  const said = () => page.document.querySelector('[role=dialog]')!.textContent!;
  expect(said()).toContain('Not sent yet');
  await shown.leave();
  const again = chat();
  await openWaiting(again, { mode: 'dictate', engine: 'cloud', clip: { ...clip, sent: true } });
  expect([said().includes('Not sent yet'), said().includes('may have reached Google')]).toEqual([false, true]);
});

test('a recording that waits for a yes to Google stays encrypted here, until nobody wants it or its chat goes', async () => {
  const { keepSpoken, discardKept, dropSpoken, spokenIn, openKept, showSpoken } = await load();
  const id = chat();
  let gone = 0;
  const waits = () => ({ mode: 'dictate' as const, engine: 'cloud' as const, clip: { ...clip, done: () => { gone += 1; } } });
  keepSpoken(id, waits());
  // Opening its window again is not a no.
  const leave = showSpoken(id, (item) => keepSpoken(id, item));
  openKept(id, spokenIn(id).windows[0]!);
  leave();
  expect([gone, spokenIn(id).windows.length]).toEqual([0, 1]);
  discardKept(id, spokenIn(id).windows[0]!);
  expect([gone, spokenIn(id).windows.length]).toEqual([1, 0]);
  keepSpoken(id, waits());
  dropSpoken(id);
  expect(gone).toBe(2);
});
