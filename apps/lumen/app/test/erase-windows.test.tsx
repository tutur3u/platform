import { beforeAll, expect, onTestFinished, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChatStreamEvent } from '../src/chat/types';
import { ApiError, type apiStream } from '../src/ui/api';
import { emptyDraft } from '../src/ui/chat-api';
import { chatSession, clearUnsent, heldSession, keepUnsent, type Submission, unsentWords } from '../src/ui/components/conversation-session';
import { MermaidImage } from '../src/ui/components/mermaid-image';
import { diagramKeeper } from '../src/ui/lib/diagrams';
import { fitBox, isCollapsed } from '../src/ui/lib/graph-camera';
import { drawGraph, type Ink, type Scene } from '../src/ui/lib/graph-draw';
import { layoutGraph } from '../src/ui/lib/graph-layout';
import { forgetErased } from '../src/ui/lib/forget-erased';
import { recordDrafts } from '../src/ui/lib/record-drafts';
import { mindStatusQuery } from '../src/ui/mind-api';
import { resolvedTheme } from '../src/ui/theme';
import { I18nProvider } from '../src/ui/i18n';
import { type WindowItem, withoutErased } from '../src/ui/window-chat';

const WORD = 'zebrafinch';
const client = new QueryClient();
let number = 0;
/** What a window does when it hears of a deletion, whichever window made it. */
const hear = (change: { records?: string[]; chats?: string[] } = {}) => forgetErased(client, { stamp: `stamp-${++number}`, records: [], chats: [], ...change });
// The first thing a window hears is what was before it opened.
beforeAll(() => forgetErased(client, { stamp: '', records: [], chats: [] }));
const failure = (text: string) => ({ id: crypto.randomUUID(), question: `> ${WORD} costs 40\n\nWhy?`, provider: 'fixture', model: 'small', phase: 'sent' as const, text });
const ask = (question: string, change: Partial<Submission> = {}): Submission => ({
  question, provider: 'fixture', model: 'small', thinking: 'standard', locale: 'en', from: { kind: 'draft' },
  observed: { scope: { kind: 'all' }, studio: [], latest: { id: 'a', createdAt: 1 } } as never, ...change,
});
/** A model that has begun to answer and never ends by itself. */
const slow = (event: ChatStreamEvent) => ((_path, options) => new Promise<void>((_resolve, reject) => {
  options.signal?.addEventListener('abort', () => reject(new ApiError('cancelled')), { once: true });
  options.onEvent(event as never);
})) as typeof apiStream;
const pause = async () => {};
/** Something only a browser has, for one test. */
const lend = (name: string, value: unknown) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  onTestFinished(() => { if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); });
};

test('kept diagrams go, and one that was still being drawn is not kept', async () => {
  // Diagrams are kept by light and dark, which a page asks its window about.
  lend('window', { matchMedia: () => ({ matches: false }) });
  lend('navigator', { language: 'en' });
  lend('document', { documentElement: {} });
  const source = `graph TD; A[${WORD}]-->B`;
  const image = { source, theme: resolvedTheme(), uri: 'data:image/svg+xml,kept' };
  const shown = () => renderToStaticMarkup(<I18nProvider><MermaidImage source={source} /></I18nProvider>).includes('svg+xml,kept');
  diagramKeeper()(image);
  expect(shown()).toBe(true);
  const late = diagramKeeper();
  await hear();
  expect(shown()).toBe(false);
  late(image);
  expect(shown()).toBe(false);
});

test('quotes and failed messages go from every chat, and the words of the person stay', async () => {
  const session = chatSession('stays');
  session.compose(() => ({ draft: { text: 'My own words', quote: `${WORD} costs 40` }, aside: { text: 'Set aside', quote: WORD }, failures: [failure(`The ${WORD}`)] }));
  keepUnsent(`> ${WORD} costs 40\n\nFor the next chat`);
  await hear();
  expect(session.read().composer).toEqual({ draft: { text: 'My own words' }, aside: { text: 'Set aside' }, failures: [] });
  expect(heldSession('stays')).toBe(session);
  expect(unsentWords()).toBe('For the next chat');
  clearUnsent();
  session.drop();
});

test('a chat deleted with the record takes its draft with it, and no other', async () => {
  const [gone, stays] = [chatSession('gone'), chatSession('kept')];
  for (const session of [gone, stays]) session.compose(() => ({ draft: { text: `About ${WORD}` }, failures: [] }));
  await hear({ chats: ['gone'] });
  expect(heldSession('gone')).toBeUndefined();
  expect(gone.words()).toBe('');
  expect(stays.words()).toBe(`About ${WORD}`);
  stays.drop();
});

test('a reply being written stops, its words go, and the question comes back without its quote', async () => {
  const session = chatSession('busy');
  const io = { stream: slow({ type: 'delta', text: `The ${WORD} costs` } as ChatStreamEvent), pause };
  const sent = session.send(client, ask(`> ${WORD} costs 40\n\nWhy so much?`), io);
  await hear();
  await sent;
  expect(session.message()).toBeUndefined();
  expect(session.read().composer).toEqual({ ...emptyDraft({ draft: { text: '' }, failures: [] }), draft: { text: 'Why so much?' } });
  // With new words in the composer, the question waits beside them.
  session.compose((composer) => ({ ...composer, draft: { text: '' } }));
  const again = session.send(client, ask(`> ${WORD} costs 40\n\nWhy so much?`), io);
  session.compose((composer) => ({ ...composer, draft: { text: 'Next question' } }));
  await hear();
  await again;
  expect(session.read().composer).toMatchObject({ draft: { text: 'Next question' }, failures: [{ question: 'Why so much?', text: '' }] });
  expect(JSON.stringify(session.read())).not.toContain(WORD);
  session.drop();
});

test('the small window forgets words saved as the record, and the questions of a chat that went with it', () => {
  const record = (id: string) => ({ kind: 'file' as const, record: { id } as NonNullable<WindowItem['saved']>['record'] });
  const items: WindowItem[] = [
    { id: '1', text: `The ${WORD} costs 40`, state: 'done', saved: record('r1') }, { id: '2', text: 'Another note', state: 'done', saved: record('r2') },
    { id: '3', text: `What does the ${WORD} cost?`, state: 'done', asked: true }, { id: '4', text: 'A note not saved yet', state: 'failed' },
    { id: '5', text: `Why the ${WORD}?`, state: 'failed', asked: true }, { id: '6', text: 'Being answered', state: 'working', asked: true },
  ];
  const left = (records: string[], chats: string[]) => {
    const state = withoutErased({ items, thread: 'small' }, { stamp: 'x', records, chats });
    return [state.thread, state.items.map((item) => item.id).join('')];
  };
  expect(left(['r1'], [])).toEqual(['small', '2346']);
  expect(left(['r1'], ['small'])).toEqual([undefined, '24']);
  expect(left(['r9'], ['other'])).toEqual(['small', '12346']);
  // A quote goes from every question, also from one that is being kept as a note. What the person quotes in a note of their own stays.
  const quote = `> The ${WORD} costs 40\n\nWhy?`;
  const quoting: WindowItem[] = [{ id: '1', text: quote, state: 'working', asked: true }, { id: '2', text: quote, state: 'done', asked: true, turnId: 't' },
    { id: '3', text: quote, state: 'failed', asked: false, quotes: true }, { id: '4', text: quote, state: 'failed', asked: false }];
  expect(withoutErased({ items: quoting }, { stamp: 'x', records: ['r1'], chats: [] }).items.map((item) => item.text)).toEqual(['Why?', 'Why?', 'Why?', quote]);
});

test('titles that Graph measured go, so the next drawing measures all of them again', async () => {
  lend('Path2D', class { moveTo() {} lineTo() {} arc() {} closePath() {} quadraticCurveTo() {} });
  const size = { width: 1160, height: 700 };
  const nodes = Array.from({ length: 12 }, (_, index) => ({ id: `n${index}`, collectionId: 'notes', title: `The ${WORD} number ${index}`, degree: index ? 1 : 11 }));
  const layout = layoutGraph({ nodes, edges: nodes.slice(1).map((node) => ({ source: node.id, target: 'n0', field: 'body' })), truncated: false }, { linkedOnly: false, projects: new Set(), aspect: 1.6, width: 1160 });
  const near = new Map(nodes.map((node, index) => [node.id, new Set(index ? ['n0'] : nodes.slice(1).map((item) => item.id))]));
  const camera = fitBox(layout.bounds, size);
  const scene = { layout, near, camera, size, collapsed: isCollapsed(camera, camera), order: ['notes'], matches: null, reserved: [], untitled: 'Untitled', loose: 'No links yet', groupName: (group) => group.anchor.title, glyphs: new Map(), suggested: [], fade: 1, selected: 'n0' } as Scene;
  const ink: Ink = { tones: Array.from({ length: 12 }, () => '#000'), text: '#000', muted: '#000', card: '#fff', border: '#000', ring: '#000', added: '#000', removed: '#000', font: 'sans-serif' };
  let measured: string[] = [];
  const context = new Proxy({} as Record<string, unknown>, { get: (value, key) => key === 'measureText' ? (text: string) => { measured.push(text); return { width: text.length * 6 }; }
    : key in value ? value[key as string] : () => {} }) as unknown as CanvasRenderingContext2D;
  const draw = () => { measured = []; drawGraph(context, ink, scene); return measured; };
  const first = draw();
  expect(first.some((text) => text.includes(WORD))).toBe(true);
  expect(draw()).toEqual([]);
  await hear();
  expect(draw()).toEqual(first);
});

test('a window forgets once for each deletion, and hears of it in the background too', async () => {
  const erased = { stamp: 'the-same', records: ['r1'], chats: [] };
  recordDrafts.type('r1', 'title', WORD, '');
  recordDrafts.type('fact:r1', 'value', WORD, '');
  client.setQueryData(['records', 'r1'], { title: WORD });
  await forgetErased(client, erased);
  expect(recordDrafts.get('r1').values).toEqual({});
  expect(recordDrafts.get('fact:r1').values).toEqual({});
  expect(client.getQueryData(['records', 'r1'])).toBeUndefined();
  const session = chatSession('later');
  session.compose(() => ({ draft: { text: 'New', quote: 'A new quote' }, failures: [] }));
  await forgetErased(client, erased);
  // Lumen started again: it only knows that nothing was deleted since, or that something was which this window never heard of.
  await forgetErased(client, { ...erased, records: [] });
  expect(session.read().composer.draft.quote).toBe('A new quote');
  await forgetErased(client, { stamp: 'missed', records: [], chats: [] });
  expect(session.read().composer.draft.quote).toBeUndefined();
  session.drop();
  expect(mindStatusQuery.refetchIntervalInBackground).toBe(true);
});

test('what was deleted before a window opened takes nothing from it, unless it was saving something before it heard', async () => {
  const quote = 'A new quote';
  for (const saving of [false, true]) {
    // A module of its own, as in a window that was just opened.
    const path = `../src/ui/lib/forget-erased.ts?${crypto.randomUUID()}`;
    const { forgetErased, heardErasure }: typeof import('../src/ui/lib/forget-erased') = await import(path);
    const session = chatSession(`opened-${saving}`);
    session.compose(() => ({ draft: { text: 'New', quote }, failures: [] }));
    if (saving) expect(heardErasure()).toBe('');
    await forgetErased(client, { stamp: 'before', records: [], chats: [] });
    expect(session.read().composer.draft.quote).toBe(saving ? undefined : quote);
    expect(heardErasure()).toBe('before');
    session.drop();
  }
});
