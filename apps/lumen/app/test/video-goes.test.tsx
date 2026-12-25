import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import type { RawDetail } from '../src/data/raw-types';
import { browserPage, eventually, rest } from './browser-page';

/** What the page says before a file of this kind can go to a service. */
const TOLD = {
  'video/mp4': 'Gemini or OpenAI would get the whole video: its pictures, its sound and everything saved in the file, such as place and date.',
  'image/jpeg': 'Gemini would get the original photo with everything saved in the file, such as place and date.',
  'audio/mpeg': 'Gemini or OpenAI would get the original recording with everything saved in the file, such as place and date.',
};
type Kind = keyof typeof TOLD;
let mime = '';
const sent: unknown[] = [];
const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0];
  if (path === '/api/collections') return Response.json([]);
  if (path === '/api/data/raw/one/extract') { sent.push(JSON.parse(String(init!.body))); return Response.json({}); }
  if (path !== '/api/data/raw/one') return Response.json({ error: 'not_found' }, { status: 404 });
  const detail: RawDetail = {
    input: {
      id: 'one', collectionId: 'library', hash: '0'.repeat(64), kind: 'media', mime, title: 'Harbour', origin: '', ts: 1, bytes: 9, synthetic: false, status: 'needs-extract',
      lens: { id: 'lens', version: 1, name: 'Lens', goal: '', important: [], vocabulary: [], halfLifeDays: null },
    },
    text: null, reviews: [],
  };
  return Response.json(detail);
});
// Dialogs also need these two of the page.
const before = ['CustomEvent', 'NodeFilter'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
  const { CustomEvent } = page as unknown as { CustomEvent: unknown };
  for (const [name, value] of Object.entries({ CustomEvent, NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 } })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
});
afterAll(() => { for (const [name, found] of before) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name); });
let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

const words = () => page.document.body.textContent ?? '';
/** Opens a saved original of this kind, up to its ways to a service. */
async function open(kind: Kind) {
  mime = kind; sent.length = 0;
  const [{ createRoot }, queries, { RawDetailDialog }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/raw-detail'), import('../src/ui/i18n'),
  ]);
  const client = new queries.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = createRoot(page.document.getElementById('root')! as unknown as HTMLElement);
  app.render(<I18nProvider><queries.QueryClientProvider client={client}><RawDetailDialog id="one" close={() => {}} /></queries.QueryClientProvider></I18nProvider>);
  stop = async () => { app.unmount(); await rest(); client.clear(); };
  await eventually(() => words().includes('Send to Gemini'));
}

/** Says all of it above every way to a service, and nothing about another kind of file. */
async function told(kind: Kind, ways: string[]) {
  await open(kind);
  for (const [other, text] of Object.entries(TOLD)) expect([other, words().includes(text)]).toEqual([other, other === kind]);
  expect(['Send to Gemini to read the text', 'Send to OpenAI to write down the speech'].filter((way) => words().includes(way))).toEqual(ways);
  for (const way of ways) expect(words().indexOf(TOLD[kind])).toBeLessThan(words().indexOf(way));
  expect(sent).toEqual([]);
}

test('before a video can go to a service, the page says that its pictures and everything else in it go too', () =>
  told('video/mp4', ['Send to Gemini to read the text', 'Send to OpenAI to write down the speech']));

test('before a photo can go to a service, the page says that everything saved in it goes too', () =>
  told('image/jpeg', ['Send to Gemini to read the text']));

test('before a recording can go to a service, the page says that everything saved in it goes too', () =>
  told('audio/mpeg', ['Send to Gemini to read the text', 'Send to OpenAI to write down the speech']));
