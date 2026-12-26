import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { archiveResponse } from '../src/data/archive';
import type { RetentionCategory } from '../src/insights/retention-types';
import { browserPage, eventually, rest } from './browser-page';

const { guard } = createRequire(import.meta.url)('../desktop/microphone.cjs');
const real = globalThis.fetch;
const OLDER = 'the older file';
const BIG = 'x'.repeat(300_000);
const RESEARCH = 'lumen-research.tar';
const MEDIA = 'lumen-retention-media.tar';
type Kind = 'data' | RetentionCategory;
const FAILED = 'The export was not saved.';

/** What Lumen answers when it is asked for the archive. It goes through a real connection. */
let archive: () => Response | Promise<Response>;
let eligible: RetentionCategory;
const deleted: string[] = [];
let server: ReturnType<typeof Bun.serve>;
const page = browserPage(async (path, init) => {
  const { pathname } = new URL(path, 'http://localhost');
  if (pathname === '/api/data/research-export' || pathname.endsWith('/media')) return real(new URL(pathname, server.url), { headers: init?.headers });
  if (pathname === '/api/retention') return Response.json(['usage', 'media'].map((category) => ({ category, keep: 30, master: false, bytes: 10, total: 1, monthlyBytes: 0, eligible: category === eligible ? 1 : 0 })));
  if (pathname === '/api/retention/preview') return Response.json({ token: 'plan', cutoff: 1, category: eligible, keep: 30, remove: 1, bytes: 10 });
  if (pathname === '/api/retention/plan/export') return Response.json({ rows: ['one'] });
  if (pathname === '/api/retention/plan/confirm') { deleted.push(pathname); return Response.json({ removed: 1, settings: [] }); }
  return Response.json({ error: 'not_found' }, { status: 404 });
});

/** The Mac app around the page: its own answers about permissions, and what Electron does with a download. */
const mac = { folder: '', choice: 'save' as 'save' | 'cancel' | 'full', asked: 0, pickers: 0, there: Promise.resolve() };
const listeners = new Set<(url: string, state: string) => void>();
const handlers: { check?: (...asked: unknown[]) => boolean; request?: (...asked: unknown[]) => void } = {};
async function download(url: string, name: string, file: Blob) {
  mac.asked += 1;
  const tell = (state: string) => { for (const listener of [...listeners]) listener(url, state); };
  // As in Electron, the answer never comes before the page has gone on.
  await rest(1);
  if (mac.choice !== 'save') return tell(mac.choice === 'cancel' ? 'cancelled' : 'interrupted');
  await mac.there;
  writeFileSync(join(mac.folder, 'part'), await file.bytes());
  renameSync(join(mac.folder, 'part'), join(mac.folder, name));
  tell('completed');
}
/** The page's own save window, as in Electron 42: it empties the file at once and then asks Lumen whether the page may write. */
async function showSaveFilePicker({ suggestedName }: { suggestedName: string }) {
  mac.pickers += 1;
  writeFileSync(join(mac.folder, suggestedName), '');
  return { createWritable: async () => { if (!handlers.check!(null, 'fileSystem', 'http://127.0.0.1:1', { fileAccessType: 'writable' })) throw new DOMException('refused', 'NotAllowedError'); throw new Error('Lumen lets pages write files'); } };
}

const inMacApp = page as unknown as { lumenDownloads?: unknown; showSaveFilePicker?: unknown };
const before = ['CustomEvent', 'NodeFilter'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
const files = new Map<string, Blob>();
const { createObjectURL } = URL;
const { blob } = Response.prototype;
beforeAll(() => {
  const { CustomEvent } = page as unknown as { CustomEvent: unknown };
  for (const [name, value] of Object.entries({ CustomEvent, NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 } })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  (page.HTMLElement as unknown as { prototype: Record<string, unknown> }).prototype.scrollIntoView = () => {};
  URL.createObjectURL = (file: Blob) => { const url = createObjectURL(file); files.set(url, file); return url; };
  const make = page.document.createElement.bind(page.document);
  page.document.createElement = ((name: string, ...more: []) => {
    const made = make(name, ...more) as unknown as HTMLAnchorElement;
    if (name === 'a') made.click = () => { void download(made.href, made.download, files.get(made.href)!); };
    return made;
  }) as never;
  const ses = { setPermissionCheckHandler: (run: never) => { handlers.check = run; }, setPermissionRequestHandler: (run: never) => { handlers.request = run; } };
  guard({ ses, wc: new EventEmitter(), origin: 'http://127.0.0.1:1', askSystem: async () => true });
  server = Bun.serve({ port: 0, fetch: () => archive() });
});
afterAll(async () => {
  for (const [name, found] of before) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name);
  URL.createObjectURL = createObjectURL;
  await server.stop(true);
});
let stop: (() => Promise<void>) | undefined;
beforeEach(() => {
  Object.assign(mac, { folder: mkdtempSync(join(tmpdir(), 'export-')), choice: 'save', asked: 0, pickers: 0, there: Promise.resolve() });
  for (const name of [RESEARCH, MEDIA, 'lumen-retention-usage.json']) writeFileSync(join(mac.folder, name), OLDER);
  Object.assign(inMacApp, { lumenDownloads: { onEnd: (listener: (url: string, state: string) => void) => { listeners.add(listener); return () => listeners.delete(listener); } }, showSaveFilePicker });
  deleted.length = 0;
  archive = whole;
});
afterEach(async () => {
  await stop?.();
  stop = undefined;
  Response.prototype.blob = blob;
  rmSync(mac.folder, { recursive: true, force: true });
});

const whole = () => archiveResponse('a.tar', [{ name: 'one.txt', content: new Blob(['one']) }, { name: 'two.txt', content: new Blob([BIG]) }]);
const kept = (name: string) => readFileSync(join(mac.folder, name), 'utf8');
/** Nobody was asked for a place, and nothing changed at any. */
async function untouched(asked = 0) {
  await rest(60);
  expect([mac.asked, mac.pickers, readdirSync(mac.folder).sort().map(kept)]).toEqual([asked, 0, [OLDER, OLDER, OLDER]]);
}

/** The settings with one of the two buttons, up to the press on it. */
async function open(kind: Kind, mutations = {}) {
  eligible = kind === 'data' ? 'media' : kind;
  const [{ createRoot }, queries, { DataSection }, { RetentionSettings }, { I18nProvider }, { TooltipProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/settings-data'), import('../src/ui/components/retention-settings'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'),
  ]);
  const client = new queries.QueryClient({ defaultOptions: { queries: { retry: false }, mutations } });
  const app = createRoot(page.document.getElementById('root')! as unknown as HTMLElement);
  const show = (there: boolean) => app.render(<I18nProvider><queries.QueryClientProvider client={client}><TooltipProvider>{there && (kind === 'data' ? <DataSection /> : <RetentionSettings open />)}</TooltipProvider></queries.QueryClientProvider></I18nProvider>);
  show(true);
  stop = async () => { app.unmount(); await rest(); client.clear(); };
  const buttons = (name: string) => [...page.document.querySelectorAll('button')].filter((button) => button.textContent === name || button.getAttribute('aria-label') === name);
  const off = (name: string) => buttons(name)[0]!.hasAttribute('disabled');
  const press = async (name: string) => {
    await eventually(() => buttons(name).length > 0 && !off(name));
    buttons(name).at(-1)!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }) as never);
    await rest();
  };
  const words = () => [...page.document.querySelectorAll('[role="status"]')].map((line) => line.textContent).join(' ');
  const review = () => press('Review 1 old entries');
  if (kind !== 'data') await review();
  /** Closes the window with the deletion, or leaves the settings altogether, and comes back to it. */
  const again = async (way: 'window' | 'settings') => {
    if (way === 'window') await press('Cancel');
    else { show(false); await rest(); show(true); }
    await eventually(() => page.document.querySelectorAll('[role="dialog"]').length === 0);
    await review();
    await eventually(() => buttons('Confirm deletion').length > 0);
  };
  return { press, words, off, review, again, start: () => press(kind === 'data' ? 'Download' : 'Export first'), says: (text: string) => eventually(() => words().includes(text)) };
}
const BUTTONS = [['data', RESEARCH], ['media', MEDIA]] as const;

test('the Mac app gives no page the right to write files, whoever asks', () => {
  const answers: boolean[] = [];
  for (const fileAccessType of ['writable', 'readable']) {
    expect(handlers.check!(null, 'fileSystem', 'http://127.0.0.1:1', { fileAccessType })).toBe(false);
    handlers.request!({}, 'fileSystem', (yes: boolean) => answers.push(yes), { isMainFrame: true, requestingUrl: 'http://127.0.0.1:1/', fileAccessType });
  }
  expect(answers).toEqual([false, false]);
});

for (const [kind, name] of BUTTONS) {
  test(`${name}: the whole archive replaces the older one, and "Exported" comes only once it is there`, async () => {
    let fetched = () => {};
    let there = () => {};
    const held = new Promise<void>((done) => { fetched = done; });
    mac.there = new Promise<void>((done) => { there = done; });
    archive = async () => { await held; return whole(); };
    const at = await open(kind);
    await at.start();
    await at.says('Preparing the export.');
    if (kind === 'media') expect(at.off('Confirm deletion')).toBe(true);
    await untouched();
    fetched();
    await eventually(() => mac.asked === 1);
    await untouched(1);
    expect(at.words()).not.toContain('Exported');
    if (kind === 'media') expect(at.off('Confirm deletion')).toBe(true);
    there();
    await at.says(`Exported ${name}`);
    const found = await new Bun.Archive(await Bun.file(join(mac.folder, name)).arrayBuffer()).files();
    expect([await found.get('one.txt')!.text(), await found.get('two.txt')!.text(), mac.pickers]).toEqual(['one', BIG, 0]);
    if (kind === 'media') expect(at.off('Confirm deletion')).toBe(false);
  });

  test(`${name}: whatever goes wrong while fetching is said and stays, and the older archive too`, async () => {
    const at = await open(kind);
    const fails = async (said: string) => {
      await at.start();
      await at.says(`${FAILED} ${said}`);
      await untouched();
      // It is no message that passes.
      expect(at.words()).toContain(FAILED);
    };
    archive = () => Response.json({ error: 'data_invalid' }, { status: 400 });
    await fails('');
    // A file in it can no longer be read.
    let sent = 0;
    const gone = { size: 300_000, stream: () => new ReadableStream({ pull(controller) { if (sent++) controller.error(new Error('gone')); else controller.enqueue(new Uint8Array(100_000).fill(1)); } }) } as unknown as Blob;
    archive = () => archiveResponse('a.tar', [{ name: 'one.txt', content: new Blob(['one']) }, { name: 'two.txt', content: gone }]);
    await fails('It broke off before it was complete.');
    // The connection says that all is well, but the end is missing: before anything, in the middle of a file, and after a whole one.
    const bytes = new Uint8Array(await whole().arrayBuffer());
    for (const length of [0, 512, 1_024, 150_000, bytes.length - 1_024, bytes.length - 1]) {
      archive = () => new Response(bytes.slice(0, length));
      await fails('It broke off before it was complete.');
    }
    archive = whole;
    // The browser takes no more, although Lumen goes on sending.
    Response.prototype.blob = async function () { await this.body?.getReader().read(); throw new TypeError('Failed to fetch'); };
    await fails('It is too large to prepare here.');
  });

  test(`${name}: Cancel and a full disk are said, and are no export`, async () => {
    const at = await open(kind);
    mac.choice = 'cancel';
    await at.start();
    await at.says('because you cancelled it');
    mac.choice = 'full';
    await at.start();
    await at.says(`${FAILED} The file could not be written.`);
    await untouched(2);
  });
}

test('other old entries: the deletion waits through the preview, and closing it is no export', async () => {
  const at = await open('usage');
  await at.start();
  await eventually(() => page.document.querySelectorAll('[role="dialog"]').length === 2);
  expect(at.off('Confirm deletion')).toBe(true);
  await at.press('Cancel');
  await at.says('because you cancelled it');
  await untouched();
  let there = () => {};
  mac.there = new Promise<void>((done) => { there = done; });
  await at.start();
  await at.press('Download');
  await eventually(() => mac.asked === 1);
  expect([at.words().includes('Exported'), at.off('Confirm deletion')]).toEqual([false, true]);
  there();
  await at.says('Exported lumen-retention-usage.json');
  expect(JSON.parse(kept('lumen-retention-usage.json'))).toEqual({ rows: ['one'] });
  await at.press('Confirm deletion');
  await eventually(() => deleted.length === 1);
});

for (const way of ['window', 'settings'] as const) for (const [choice, said] of [['save', `Exported ${MEDIA}`], ['cancel', 'because you cancelled it'], ['full', `${FAILED} The file could not be written.`]] as const) {
  test(`the deletion still waits after the ${way} was closed and opened again, until the export has ended (${choice})`, async () => {
    let fetched = () => {};
    const held = new Promise<void>((done) => { fetched = done; });
    archive = async () => { await held; return whole(); };
    mac.choice = choice;
    const at = await open('media');
    await at.start();
    await at.says('Preparing the export.');
    await at.again(way);
    expect([at.off('Confirm deletion'), at.off('Export first'), at.words().includes('Preparing the export.')]).toEqual([true, true, true]);
    fetched();
    // How it ended is said in the window that is open now.
    await at.says(said);
    expect([at.off('Confirm deletion'), at.off('Export first'), mac.asked]).toEqual([false, false, 1]);
    await at.press('Confirm deletion');
    await eventually(() => deleted.length === 1);
  });
}

test('an export that fails while the window is closed is told when it opens again', async () => {
  let fetched = () => {};
  const held = new Promise<void>((done) => { fetched = done; });
  archive = async () => { await held; return new Response('half'); };
  const at = await open('media');
  await at.start();
  await at.says('Preparing the export.');
  await at.press('Cancel');
  fetched();
  await rest(200);
  await at.review();
  await at.says(`${FAILED} It broke off before it was complete.`);
  expect(at.off('Confirm deletion')).toBe(false);
  await untouched();
});

test('how an export failed is still said long after the settings were left and opened again', async () => {
  let fetched = () => {};
  const held = new Promise<void>((done) => { fetched = done; });
  archive = async () => { await held; return new Response('half'); };
  // Whatever nobody watches is dropped after a moment here, instead of after five minutes.
  const at = await open('media', { gcTime: 50 });
  await at.start();
  await at.says('Preparing the export.');
  await at.again('settings');
  fetched();
  await at.says(`${FAILED} It broke off before it was complete.`);
  await rest(400);
  expect(at.words()).toContain(`${FAILED} It broke off before it was complete.`);
  expect(at.off('Confirm deletion')).toBe(false);
  await untouched();
});

test('leaving the settings with a preview open is no export, and nothing waits for it any more', async () => {
  const at = await open('usage');
  await at.start();
  await eventually(() => page.document.querySelectorAll('[role="dialog"]').length === 2);
  await at.again('settings');
  await eventually(() => !at.off('Confirm deletion'));
  await untouched();
  await at.start();
  await eventually(() => page.document.querySelectorAll('[role="dialog"]').length === 2);
});

test('what was said about one plan is not said about the next', async () => {
  const at = await open('media');
  mac.choice = 'cancel';
  await at.start();
  await at.says('because you cancelled it');
  await at.press('Cancel');
  await at.review();
  await eventually(() => page.document.querySelectorAll('[role="dialog"]').length === 1);
  expect(at.words()).not.toContain('cancelled');
});

test('a browser says nothing about the end, so the person is asked to look', async () => {
  delete inMacApp.lumenDownloads;
  const at = await open('media');
  await at.start();
  await at.says('Make sure that the file is there before you delete anything.');
  expect(at.words()).not.toContain('Exported');
});

async function savePreview() {
  const [{ createRoot }, { ExportPreview }, { I18nProvider }, { TooltipProvider }, { toast }, query] = await Promise.all([
    import('react-dom/client'), import('../src/ui/components/export-preview'), import('../src/ui/i18n'),
    import('@tuturuuu/ui/tooltip'), import('@tuturuuu/ui/sonner'), import('@tanstack/react-query'),
  ]);
  const client = new query.QueryClient();
  const root = createRoot(page.document.getElementById('root')! as unknown as HTMLElement);
  stop = async () => { root.unmount(); await rest(); client.clear(); };
  const file = { fileName: 'notes.json', content: '{"notes":[]}' };
  root.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider>
    <ExportPreview file={file} close={() => {}} />
  </TooltipProvider></query.QueryClientProvider></I18nProvider>);
  const button = () => [...page.document.querySelectorAll('button')].find((item) => item.textContent === 'Download');
  await eventually(() => Boolean(button()));
  const known = new Set(toast.getHistory());
  button()!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }) as never);
  await eventually(() => mac.asked === 1);
  return () => toast.getHistory().filter((item) => !known.has(item)).map((item) => (item as { title?: string }).title);
}

test('the preview waits for the saved file', async () => {
  let finish = () => {};
  mac.there = new Promise<void>((resolve) => { finish = resolve; });
  const notices = await savePreview();
  expect(notices()).toEqual([]);
  finish();
  await eventually(() => notices().length > 0);
  expect(notices()).toEqual(['Exported notes.json']);
  expect(kept('notes.json')).toBe('{"notes":[]}');
});

test('cancelling a preview save is quiet', async () => {
  mac.choice = 'cancel';
  const notices = await savePreview();
  await eventually(() => listeners.size === 0);
  await rest();
  expect(notices()).toEqual([]);
});

test('the browser gets a reminder for a preview', async () => {
  delete inMacApp.lumenDownloads;
  mac.choice = 'cancel';
  const notices = await savePreview();
  await eventually(() => notices().length > 0);
  expect(notices()).toEqual([expect.stringContaining('your browser is saving it')]);
});

test('a preview reports a file that could not be written', async () => {
  mac.choice = 'full';
  const notices = await savePreview();
  await eventually(() => notices().length > 0);
  expect(notices()).toEqual([expect.stringContaining('The file could not be written.')]);
});

async function selectedCollections() {
  const [{ createRoot }, { useRecordExport }, { I18nProvider }, { toast }] = await Promise.all([
    import('react-dom/client'), import('../src/ui/lib/use-export'), import('../src/ui/i18n'), import('@tuturuuu/ui/sonner'),
  ]);
  let save: ReturnType<typeof useRecordExport> | undefined;
  function Selection() {
    save = useRecordExport();
    return null;
  }
  const root = createRoot(page.document.getElementById('root')! as unknown as HTMLElement);
  stop = async () => { root.unmount(); await rest(); };
  root.render(<I18nProvider><Selection /></I18nProvider>);
  await eventually(() => Boolean(save));
  const parts = ['First', 'Second', 'Third'].map((name) => ({
    collection: { id: name, name, kind: 'dataset' as const, fields: [], createdAt: 0, updatedAt: 0, count: 1 },
    records: [{ id: name, collectionId: name, data: { name }, createdAt: 0, updatedAt: 0 }],
  }));
  const known = new Set(toast.getHistory());
  const notices = () => toast.getHistory().filter((item) => !known.has(item)).map((item) => (item as { title?: string }).title);
  return { notices, run: () => save!(parts, 'json') };
}

test('Explorer counts saved collections once after the last choice', async () => {
  const { run, notices } = await selectedCollections();
  let finish = () => {};
  const last = new Promise<void>((resolve) => { finish = resolve; });
  const chooseNext = () => {
    mac.choice = 'save';
    if (mac.asked === 2) mac.there = last;
  };
  mac.choice = 'cancel';
  listeners.add(chooseNext);
  try {
    const done = run();
    await eventually(() => mac.asked === 3);
    expect(notices()).toEqual([]);
    finish();
    await done;
    expect(notices()).toEqual(['Exported 2 records in 2 files']);
    expect(readdirSync(mac.folder).filter((name) => /^(first|second|third)\.json$/.test(name)).sort()).toEqual(['second.json', 'third.json']);
  } finally {
    listeners.delete(chooseNext);
    finish();
  }
});

test('Explorer still offers the last file when the middle one fails', async () => {
  const { run, notices } = await selectedCollections();
  const next = () => { mac.choice = mac.asked === 1 ? 'full' : 'save'; };
  listeners.add(next);
  try {
    await run();
    expect(mac.asked).toBe(3);
    expect(notices()).toEqual(['Exported 2 records in 2 files', expect.stringContaining('The file could not be written.')]);
    expect(readdirSync(mac.folder).filter((name) => /^(first|second|third)\.json$/.test(name)).sort()).toEqual(['first.json', 'third.json']);
  } finally {
    listeners.delete(next);
  }
});

test('Explorer reminds the person once when the browser takes the files', async () => {
  delete inMacApp.lumenDownloads;
  mac.choice = 'cancel';
  const { run, notices } = await selectedCollections();
  await run();
  expect(mac.asked).toBe(3);
  expect(notices()).toEqual([expect.stringContaining('your browser is saving it')]);
  await rest();
});
