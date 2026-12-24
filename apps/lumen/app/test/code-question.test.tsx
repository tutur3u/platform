import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRoot } from 'react-dom/client';
import { openApp } from '../src/app';
import type { Reading } from '../src/mind/import-many';
import type { ImportReport } from '../src/mind/import-report';
import { LIBRARY } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { browserPage, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

const page = browserPage();
const usual = globalThis.fetch;
let data: ReturnType<typeof temporaryHome>, files: ReturnType<typeof temporaryHome>, app: ReturnType<typeof openApp>;
let close: (() => Promise<void>) | undefined;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(async () => { await close?.(); close = undefined; globalThis.fetch = usual; app.close(); data.cleanup(); files.cleanup(); });

const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const scan = (progress = () => {}) => app.mind.sources.scan(new AbortController().signal, progress);
const rows = (id: string) => Object.fromEntries((app.store.db.query('SELECT path, coalesce(reason, state) AS state FROM mind_files WHERE source_id = ? ORDER BY path').all(id) as { path: string; state: string }[]).map(({ path, state }) => [path, state]));
const answer = (id: string, read: boolean) => call('POST', `/api/mind/sources/${id}/code`, { read });
const report = (id: string) => call<ImportReport>('GET', `/api/mind/sources/${id}/report`);
const asked = async () => Object.fromEntries((await call<Reading>('GET', '/api/mind/reading')).sources.filter(({ code }) => code).map(({ name, code }) => [name, code]));
/** Library is only there once something is in it. */
const count = () => app.store.listCollections().some(({ id }) => id === LIBRARY) ? app.store.listRecords(LIBRARY, { limit: 1_000 }).records.length : 0;

async function connect(name: string, content: Record<string, string>) {
  const root = join(realpathSync(files.home), name);
  if (name.endsWith('.zip')) writeFileSync(root, zip(content));
  else for (const [path, text] of Object.entries(content)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  return (await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [root] })).added[0]!;
}
const HARBOUR = { 'plan.md': 'A plan.', 'tide.py': 'tide = 3\n', 'src/quay.ts': 'export const quay = 5;\n' };

test('code of a new folder or zip waits, and its number is known before the first file is read', async () => {
  const harbour = await connect('Harbour', HARBOUR), letters = await connect('Letters.zip', { 'letter.md': 'A letter.', 'send.sh': 'echo sent\n' });
  const early: Promise<unknown>[] = [];
  await scan(() => { if (!early.length) early.push(asked(), report(harbour).then(({ code }) => code)); });
  expect(await Promise.all(early)).toEqual([{ Harbour: 2 }, { waiting: 2, asks: true, records: 0, reads: true }]);
  expect(await asked()).toEqual({ 'Harbour': 2, 'Letters.zip': 1 });
  expect([rows(harbour), rows(letters)]).toEqual([{ 'plan.md': 'done', 'src/quay.ts': 'mind_code', 'tide.py': 'mind_code' }, { 'letter.md': 'done', 'send.sh': 'mind_code' }]);
  // Nothing was skipped: Lumen asks about it.
  expect(app.mind.timeline.list({ kind: 'skipped' })).toEqual([]);
});

test('a yes counts only for the folder it was given for, and a refused request is none', async () => {
  const harbour = await connect('Harbour', HARBOUR), quay = await connect('Quay', HARBOUR);
  await scan();
  for (const body of [undefined, {}, { read: 'true' }, { read: 1 }, { read: null }, { read: true, seen: 'x' }]) await expect(call('POST', `/api/mind/sources/${harbour}/code`, body)).rejects.toThrow('invalid_request');
  await scan();
  expect([count(), await asked()]).toEqual([2, { Harbour: 2, Quay: 2 }]);
  await answer(harbour, true);
  expect(await asked()).toEqual({ Quay: 2 });
  await scan();
  expect([rows(harbour)['tide.py'], rows(quay)['tide.py']]).toEqual(['done', 'mind_code']);
  // A No ends the question. Connected again it is another source, whose code nobody asked for.
  await answer(quay, false);
  expect(await asked()).toEqual({});
  await call('DELETE', `/api/mind/sources/${harbour}`);
  const again = await connect('Harbour', { 'new.py': 'new = 1\n' });
  await scan();
  expect(rows(again)).toEqual({ 'new.py': 'mind_code', 'plan.md': 'done', 'src/quay.ts': 'mind_code', 'tide.py': 'mind_code' });
  // One that is paused is not asked about beside the others.
  await call('PATCH', `/api/mind/sources/${again}`, { paused: true });
  expect(await asked()).toEqual({});
});

test('a yes while other files are read counts at once, and what was passed over before it follows right after', async () => {
  const id = await connect('Harbour', { 'a.py': 'tide = 3\n', 'm.py': 'pier = 4\n', 'z.py': 'quay = 5\n' });
  // One file in the middle stays open until the yes is given, so reading is not over before, however fast it is.
  const sources = app.mind.sources as unknown as { read: (...all: unknown[]) => Promise<unknown> };
  const read = sources.read.bind(sources);
  let goOn = () => {};
  const given = new Promise<void>((resolve) => { goOn = resolve; });
  let reached = false;
  sources.read = async (...all) => { if ((all[2] as { path: string }).path === 'm.py') { reached = true; await given; } return read(...all); };
  app.mind.start();
  void app.mind.run(true);
  await eventually(() => reached);
  expect([rows(id)['a.py'], app.mind.busy]).toEqual(['mind_code', true]);
  await answer(id, true);
  goOn();
  // The next pass by itself would be a minute later.
  await eventually(() => ['a.py', 'm.py', 'z.py'].every((path) => rows(id)[path] === 'done'));
}, 30_000);

/** The question as a page shows it, answered by the app above. `fails` stops requests on their way. */
async function shown(fails: (path: string) => boolean = () => false) {
  const { I18nProvider, useI18n } = await import('../src/ui/i18n');
  const { CodeQuestions } = await import('../src/ui/components/code-questions');
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (fails(path)) return Response.json({ error: 'internal_error' }, { status: 500 });
    try { return Response.json(await dispatch(app.routes, new Request(`http://localhost${path}`, init))); } catch (error) { return Response.json({ error: (error as { code: string }).code }, { status: 400 }); }
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let speak: (language: 'en' | 'vi') => void = () => {};
  function Shown() { speak = useI18n().setLanguage; return <CodeQuestions />; }
  const router = createRouter({ routeTree: createRootRoute({ component: Shown }), history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const root = createRoot(place as unknown as Element);
  root.render(<QueryClientProvider client={client}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>);
  close = async () => { root.unmount(); await rest(); place.remove(); client.clear(); };
  const words = () => place.textContent ?? '';
  /** As a person does it: a button is switched off while the answer before it is on its way. */
  const press = async (label: string) => {
    const button = () => [...place.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === label);
    await eventually(() => button()?.disabled === false);
    button()!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
  };
  return { words, press, speak: (language: 'en' | 'vi') => speak(language), refresh: () => client.invalidateQueries() };
}

test('one question names several folders and their code files, and each can be answered by itself', async () => {
  const harbour = await connect('Harbour', HARBOUR), letters = await connect('Letters.zip', { 'letter.md': 'A letter.', 'send.sh': 'echo sent\n' }), quay = await connect('Quay', HARBOUR);
  await scan();
  let broken = false;
  const { words, press, speak, refresh } = await shown((path) => broken && path.endsWith('/code'));
  await eventually(() => words().includes('Read the code in these 3 folders and zips too?') && words().includes('Files with code: 5.'));
  expect(words()).toContain('Lumen reads it only when you ask for it. Your other files are read either way.');
  speak('vi');
  await eventually(() => words().includes('Đọc cả mã nguồn trong 3 thư mục và tệp zip này?') && words().includes('Số tệp mã nguồn: 5.'));
  speak('en');
  await eventually(() => words().includes('Read the code in all 3'));

  // An error is no yes, and the question stays.
  broken = true;
  await press('Read the code in all 3');
  await rest(200);
  expect([harbour, letters, quay].map((id) => app.store.getSetting(`mind.code.${id}`))).toEqual(['new', 'new', 'new']);
  expect(words()).toContain('these 3 folders');
  broken = false;

  // As the app does it. Without it, a yes given while another look is under way would wait for a look that nothing starts.
  app.mind.start();
  await press('Read the code too: Letters.zip');
  await eventually(() => words().includes('these 2 folders') && rows(letters)['send.sh'] === 'done');
  await press('Leave it out: Quay');
  await eventually(() => words().includes('Read the code in “Harbour” too?') && words().includes('Files with code: 2.'));
  expect([rows(harbour)['tide.py'], rows(quay)['tide.py']]).toEqual(['mind_code', 'mind_code']);
  await press('Read the code too');
  await eventually(() => !words() && rows(harbour)['tide.py'] === 'done');
  await app.mind.run(true);
  await refresh();
  await rest(100);
  expect([words(), rows(quay)['tide.py']]).toEqual(['', 'mind_code']);
}, 30_000);

test('a yes from the page while the look for another folder is still under way is followed right after it', async () => {
  const harbour = await connect('Harbour', HARBOUR), letters = await connect('Letters.zip', { 'letter.md': 'A letter.', 'send.sh': 'echo sent\n' });
  await scan();
  // The look that reads Letters stays open at its end until the yes for Harbour is given.
  const mind = app.mind as unknown as { follow: (...all: unknown[]) => Promise<void> };
  const follow = mind.follow.bind(mind);
  let goOn = () => {};
  const given = new Promise<void>((resolve) => { goOn = resolve; });
  mind.follow = async (...all) => { await given; return follow(...all); };
  app.mind.start();
  const { words, press } = await shown();
  try {
    await press('Read the code too: Letters.zip');
    await eventually(() => words().includes('Read the code in “Harbour” too?') && rows(letters)['send.sh'] === 'done');
    await press('Read the code too');
    await eventually(() => !words());
    expect([rows(harbour)['tide.py'], app.mind.busy]).toEqual(['mind_code', true]);
  } finally { goOn(); }
  // The next look by itself would be a minute later.
  await eventually(() => rows(harbour)['tide.py'] === 'done' && rows(harbour)['src/quay.ts'] === 'done');
}, 30_000);

test('the code of a folder dropped in a browser is asked about the same way, once, and again when it could not be added', async () => {
  const { askAboutCode, droppedCode, takeCode } = await import('../src/ui/lib/dropped-code');
  const file = (path: string) => ({ path, file: new File(['tide = 3\n'], path.split('/').at(-1)!) });
  const { words, press } = await shown();
  askAboutCode([{ name: 'Harbour', files: [file('Harbour/plan.md')], over: 0, code: { files: [file('Harbour/tide.py'), file('Harbour/quay.py')], over: 0 } }, { name: 'Papers', files: [], over: 0 }]);
  await eventually(() => words().includes('Read the code in “Harbour” too?') && words().includes('Files with code: 2.') && words().includes('waits only until this page is closed'));
  expect(count()).toBe(0);
  let sent = 0;
  globalThis.fetch = (async (path: string) => { if (path === '/api/mind/files') sent += 1; throw new TypeError('offline'); }) as unknown as typeof fetch;
  await press('Read the code too');
  await eventually(() => sent > 0 && droppedCode().length === 1 && words().includes('Read the code in “Harbour” too?'));
  expect([count(), droppedCode().length]).toEqual([0, 1]);
  const [item] = droppedCode();
  expect([takeCode(item!.id)?.files.length, takeCode(item!.id)]).toEqual([2, undefined]);
  await eventually(() => !words());
}, 30_000);

test('when the connection goes on the way, the question comes back only for the files that were not added', async () => {
  const { askAboutCode, droppedCode } = await import('../src/ui/lib/dropped-code');
  const { words, press } = await shown();
  const works = globalThis.fetch;
  const names = () => count() ? app.store.listRecords(LIBRARY, { limit: 1_000 }).records.map(({ data }) => String(data.path)).sort() : [];
  const files = ['quay.py', 'tide.py', 'wind.py'].map((name) => ({ path: `Harbour/${name}`, file: new File([`where = "${name}"\n`], name) }));
  askAboutCode([{ name: 'Harbour', files: [], over: 0, code: { files, over: 0 } }]);
  await eventually(() => words().includes('Files with code: 3.'));
  let sent = 0;
  globalThis.fetch = (async (path: string, init?: RequestInit) => { if (path === '/api/mind/files' && (sent += 1) > 1) throw new TypeError('offline'); return works(path, init); }) as unknown as typeof fetch;
  await press('Read the code too');
  await eventually(() => sent > 1 && words().includes('Files with code: 2.'));
  expect(names()).toEqual(['quay.py']);
  globalThis.fetch = works;
  await press('Read the code too');
  await eventually(() => count() >= 3 && !words());
  await rest(200);
  expect([names(), droppedCode()]).toEqual([['quay.py', 'tide.py', 'wind.py'], []]);
}, 30_000);

test('a yes while one file is read by itself does not wait for the next planned look', async () => {
  // A page is read in a process of its own, which takes a moment.
  const id = await connect('Harbour', { 'tide.py': 'tide = 3\n', 'passwords.html': '<p>The harbour gate</p>' });
  await scan();
  app.mind.start();
  await app.mind.run(true);
  expect(rows(id)['tide.py']).toBe('mind_code');
  const reading = app.mind.allow(id, 'passwords.html', true);
  await eventually(() => app.mind.busy);
  await answer(id, true);
  expect(app.mind.busy).toBe(true);
  await reading;
  await eventually(() => rows(id)['tide.py'] === 'done');
}, 30_000);

test('while Autopilot is paused a yes reads that folder, and nothing else is read, linked or asked of a model', async () => {
  const harbour = await connect('Harbour', HARBOUR), quay = await connect('Quay', { 'plan.md': 'Another plan.' });
  await scan();
  app.mind.configure({ running: false });
  writeFileSync(join(realpathSync(files.home), 'Quay', 'new.md'), 'Not yet.');
  const inner = app.mind as unknown as { think: () => Promise<void>; follow: () => Promise<void>; links: { connect: () => number } };
  let worked = 0;
  inner.think = inner.follow = async () => { worked += 1; };
  inner.links.connect = () => { worked += 1; return 0; };
  // Without a yes there is nothing to read.
  await call('POST', '/api/mind/read');
  await rest(100);
  expect([rows(harbour)['tide.py'], app.mind.busy]).toEqual(['mind_code', false]);
  const { words, press, speak } = await shown();
  await eventually(() => words().includes('Read the code in “Harbour” too?') && words().includes('Autopilot stays paused. A yes reads only what is new in that folder or zip'));
  speak('vi');
  await eventually(() => words().includes('Tự động vẫn tạm dừng.'));
  speak('en');
  await eventually(() => words().includes('Read the code too'));
  await press('Read the code too');
  await eventually(() => rows(harbour)['tide.py'] === 'done' && rows(harbour)['src/quay.ts'] === 'done' && !app.mind.busy);
  expect([rows(quay), worked, app.mind.settings().running]).toEqual([{ 'plan.md': 'done' }, 0, false]);
  // Once. Without another yes nothing is read.
  await call('POST', '/api/mind/read');
  await rest(100);
  expect([rows(quay), worked]).toEqual([{ 'plan.md': 'done' }, 0]);
  app.mind.configure({ running: true });
  await app.mind.run();
  expect([rows(quay), worked > 0]).toEqual([{ 'new.md': 'done', 'plan.md': 'done' }, true]);
}, 30_000);

test('a yes given while Autopilot is paused and one file is read by itself is followed right after it', async () => {
  const id = await connect('Harbour', { 'tide.py': 'tide = 3\n', 'passwords.html': '<p>The harbour gate</p>' });
  await scan();
  app.mind.start();
  app.mind.configure({ running: false });
  const reading = app.mind.allow(id, 'passwords.html', true);
  await eventually(() => app.mind.busy);
  await answer(id, true);
  await call('POST', '/api/mind/read');
  await reading;
  await eventually(() => rows(id)['tide.py'] === 'done');
  expect(app.mind.settings().running).toBe(false);
}, 30_000);

test('while Autopilot runs, a yes still leads to a whole look', async () => {
  const harbour = await connect('Harbour', HARBOUR), quay = await connect('Quay', { 'plan.md': 'Another plan.' });
  await scan();
  writeFileSync(join(realpathSync(files.home), 'Quay', 'new.md'), 'Now.');
  await answer(harbour, true);
  await call('POST', '/api/mind/read');
  await eventually(() => rows(harbour)['tide.py'] === 'done' && rows(quay)['new.md'] === 'done');
}, 30_000);
