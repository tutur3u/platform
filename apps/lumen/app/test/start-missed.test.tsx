import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createRoot } from 'react-dom/client';
import type { Directory } from '../src/workspaces/catalog';
import { browserPage, eventually, rest } from './browser-page';

const names = { p0: 'General', p1: 'Garden', p2: 'Pond' };
let answer: Partial<Directory> = {}, asked = 0;
const page = browserPage(async () => { asked += 1; return Response.json({ root: 'p0', current: 'p0', workspaces: [{ id: 'w', name: 'Personal', projects: Object.entries(names).map(([id, name]) => ({ id, name, workspaceId: 'w' })) }], ...answer }); });
const usual = ['location', 'history', 'sessionStorage', 'lumenDesktop'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
const kept = new Map<string, string>();
let went: string[] = [], shell: (() => Promise<unknown>) | undefined;
const at = (pathname: string, hash = '') => Object.defineProperty(globalThis, 'location', { value: { pathname, hash, assign: (to: string) => { went.push(to); } }, configurable: true, writable: true });
beforeEach(() => {
  kept.clear(); went = []; asked = 0; shell = undefined;
  Object.defineProperty(globalThis, 'history', { value: { replaceState() {} }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }, configurable: true, writable: true });
  Object.defineProperty(page, 'lumenDesktop', { get: () => shell && { place: shell }, configurable: true });
});
afterEach(() => { for (const [name, found] of usual) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name); });

/** Opens the link of a start, follows it as the page does, and gives what the project that is open then has to say. */
async function start(pathname: string, list: Partial<Directory>, hash = '#token=abc') {
  const { elsewhere, justStarted, ledOn, takeMissed } = await import('../src/ui/lib/start-page');
  answer = list;
  at(pathname, hash);
  const next = await elsewhere(justStarted(location), ledOn(location));
  if (next) at(next);
  return { next, missed: takeMissed(), again: takeMissed() };
}
const missed = { id: 'p1', why: 'database' } as const, garden = { ...missed, name: 'Garden' };

test('the project that opens instead hears once which one was missed', async () => {
  expect(await start('/', { opens: 'p2', missed })).toEqual({ next: '/project/p2', missed: { ...garden, opened: 'Pond' }, again: undefined });
  // The first project opens at the main address, so nothing leads elsewhere.
  expect(await start('/', { opens: 'p0', missed })).toEqual({ next: undefined, missed: { ...garden, opened: 'General' }, again: undefined });
  // While the first project is deleted, the server has led there already.
  expect(await start('/project/p2', { opens: 'p2', missed })).toEqual({ next: undefined, missed: { ...garden, opened: 'Pond' }, again: undefined });
});

test('nothing is said when nothing was missed, on an ordinary visit, and after an update', async () => {
  expect(await start('/', { opens: 'p1' })).toEqual({ next: '/project/p1', missed: undefined, again: undefined });
  asked = 0;
  for (const pathname of ['/', '/project/p2']) expect(await start(pathname, { opens: 'p2', missed }, '#/home')).toEqual({ next: undefined, missed: undefined, again: undefined });
  shell = async () => ({ path: '/', hash: '#/home', parts: {}, spots: [] });
  expect(await start('/', { opens: 'p2', missed })).toEqual({ next: undefined, missed: undefined, again: undefined });
  expect(asked).toBe(0);
  // What an update brought back is let go once another page is open.
  await rest(150);
  const { kept: before } = await import('../src/ui/lib/same-place');
  before('any', '');
  // Back in another project than the one that opens with Lumen.
  shell = undefined;
  expect(await start('/project/p2', { opens: 'p0', missed })).toEqual({ next: undefined, missed: undefined, again: undefined });
});

test('a note for another project is not shown', async () => {
  const { elsewhere, takeMissed } = await import('../src/ui/lib/start-page');
  answer = { opens: 'p2', missed };
  at('/', '#token=abc');
  expect(await elsewhere(true)).toBe('/project/p2');
  at('/project/p1');
  expect(takeMissed()).toBeUndefined();
});

for (const [language, words] of [
  ['en', { folder: ['“Garden” couldn’t be opened', 'Lumen opened “Pond” instead.', 'Its folder was not found.'], database: ['Its database is missing or empty.'], unreadable: ['Its files could not be read just now.'], again: 'Try again' }],
  ['vi', { folder: ['Không mở được “Garden”', 'Lumen đã mở “Pond” thay thế.', 'Không tìm thấy thư mục'], database: ['bị thiếu hoặc trống'], unreadable: ['Hiện chưa đọc được tệp'], again: 'Thử lại' }],
] as const) test(`the page says why and offers the missed project again (${language})`, async () => {
  const [{ I18nProvider }, { ThemedToaster }, { StartMissed }, { toast }] = await Promise.all([import('../src/ui/i18n'), import('../src/ui/components/themed-toaster'), import('../src/ui/components/start-missed'), import('@tuturuuu/ui/sonner')]);
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  const text = () => page.document.body.textContent ?? '';
  for (const why of ['folder', 'database', 'unreadable'] as const) {
    at('/project/p2');
    kept.set('lumen-start-missed', JSON.stringify(['/project/p2', { id: 'p1', name: 'Garden', why, opened: 'Pond' }]));
    const app = createRoot(page.document.getElementById('root') as unknown as Element);
    try {
      app.render(<I18nProvider><ThemedToaster /><StartMissed /></I18nProvider>);
      await eventually(() => text().includes(words.folder[0]));
      for (const word of [words.folder[1], ...words[why]]) expect(text()).toContain(word);
      const again = [...page.document.querySelectorAll('button')].find((each) => each.textContent === words.again);
      again!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }) as never);
      expect(went.splice(0)).toEqual(['/project/p1']);
    } finally {
      // A notice goes a fifth of a second after it was closed, and it needs the page for that.
      toast.dismiss(); await rest(300); app.unmount(); await rest();
    }
  }
}, 60_000);
