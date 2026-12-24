import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A question on the page needs the events of that page, and a way to find its buttons.
const usualParts = ['CustomEvent', 'NodeFilter'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
  const { CustomEvent } = page as unknown as { CustomEvent: unknown };
  for (const [name, value] of Object.entries({ CustomEvent, NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 } })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
});
afterAll(() => { for (const [name, found] of usualParts) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name); });

const HARBOUR = { id: 'h', name: 'Harbour' };
const LARGE = ['Documents', 'Desktop'].map((name) => ({ name, path: `/home/${name}` }));

/** A menu that chooses folders. The window of the system answers when `chosen` is called. */
async function menu(work: (parts: { choose: () => Promise<void>; chosen: () => Promise<void>; leave: () => Promise<void>; posted: string[][]; opened: string[][]; asked: () => string | undefined }) => Promise<void>) {
  const [{ usePickSource }, { useWholeFolders }, { I18nProvider }, { sourcesQuery }] = await Promise.all([
    import('../src/ui/components/source-intake'), import('../src/ui/lib/whole-folder'), import('../src/ui/i18n'), import('../src/ui/mind-api'),
  ]);
  const posted: string[][] = [], opened: string[][] = [];
  let answer = () => {};
  const usual = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/sources/pick')) {
      await new Promise<void>((ready) => { answer = ready; });
      return Response.json({ cancelled: false, sources: [HARBOUR], added: ['h'], refused: [], already: 0, whole: LARGE });
    }
    if (url.endsWith('/sources') && init?.method === 'POST') {
      const { paths, whole } = JSON.parse(String(init.body)) as { paths: string[]; whole?: true };
      posted.push([...paths, ...(whole ? ['yes'] : [])]);
      const large = LARGE.filter(({ path }) => paths.includes(path));
      if (!whole && large.length) return Response.json({ sources: [HARBOUR], added: paths.includes('/h') ? ['h'] : [], refused: [], already: 0, whole: large });
      return Response.json({ sources: [{ id: 'd', name: 'Desktop' }], added: ['d'], refused: [{ name: 'Documents', reason: 'mind_no_access' }], already: 0 });
    }
    return Response.json({ error: 'not_found' }, { status: 404 });
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(sourcesQuery.queryKey, { sources: [], together: true } as never);
  let pick = () => {};
  function Menu() { const source = usePickSource(); pick = () => source.pick('folder', (added) => opened.push(added)); return null; }
  function Question() { return <p>{useWholeFolders()?.names.join(', ')}</p>; }
  const roots = [Menu, Question].map((Part) => {
    const place = page.document.createElement('div') as unknown as HTMLElement;
    page.document.body.append(place as never);
    return { place, Part, root: createRoot(place) };
  });
  const draw = () => act(async () => { for (const { Part, root } of roots) root.render(<QueryClientProvider client={client}><I18nProvider><Part /></I18nProvider></QueryClientProvider>); });
  const step = (run: () => void) => act(async () => { run(); await rest(); });
  try {
    await draw();
    await work({
      choose: () => step(() => pick()), chosen: () => step(() => answer()), leave: () => step(() => roots[0]!.root.render(null)), posted, opened,
      asked: () => roots[1]!.place.textContent || undefined,
    });
  } finally {
    await act(async () => { for (const { root, place } of roots) { root.unmount(); place.remove(); } });
    client.clear();
    await rest();
    globalThis.fetch = usual;
  }
}

test('whole folders chosen together are one question with every name, and only a yes adds them', async () => {
  const { answerWholeFolders } = await import('../src/ui/lib/whole-folder');
  await menu(async ({ choose, chosen, posted, opened, asked }) => {
    for (const yes of [false, true]) {
      await choose();
      await chosen();
      expect([asked(), posted]).toEqual(['Documents, Desktop', []]);
      // Of two answers, as with a double click, the first one counts and nothing else is asked.
      await act(async () => { answerWholeFolders(yes); answerWholeFolders(true); await rest(); });
      expect(asked()).toBeUndefined();
    }
    await eventually(() => opened.length === 3);
    expect([asked(), posted, opened]).toEqual([undefined, [[...LARGE.map(({ path }) => path), 'yes']], [['h'], ['h'], ['d']]]);
  });
});

test('the question also comes when the menu is closed by then, and nobody is taken to another page', async () => {
  const { answerWholeFolders } = await import('../src/ui/lib/whole-folder');
  await menu(async ({ choose, chosen, leave, posted, opened, asked }) => {
    await choose();
    await leave();
    await chosen();
    await eventually(() => asked() !== undefined);
    await act(async () => { answerWholeFolders(true); await rest(); });
    await eventually(() => posted.length === 1);
    expect([asked(), opened]).toEqual([undefined, []]);
  });
});

test('typed and dropped folders ask the same once, whatever else came with them, and a no connects nothing more', async () => {
  const [{ connectPlaces }, { answerWholeFolders }] = await Promise.all([import('../src/ui/lib/connect-places'), import('../src/ui/lib/whole-folder')]);
  await menu(async ({ posted, asked }) => {
    // More than one request takes, with a whole folder in each of the two.
    const places = ['/h', LARGE[0]!.path, ...Array.from({ length: 48 }, (_, at) => `/plans/${at}`), LARGE[1]!.path];
    for (const yes of [false, true]) {
      posted.length = 0;
      const told: string[][] = [];
      let over = false;
      await act(async () => { void connectPlaces(places, ({ added }) => { told.push(added); }).then(() => { over = true; }); await rest(); });
      expect([asked(), told, posted.map((paths) => paths.length)]).toEqual(['Documents, Desktop', [['h']], [50, 1]]);
      await act(async () => { answerWholeFolders(yes); await rest(); });
      await eventually(() => over);
      expect([told, posted.slice(2)]).toEqual(yes ? [[['h'], ['d']], [[...LARGE.map(({ path }) => path), 'yes']]] : [[['h']], []]);
    }
  });
});

test('a click meant for one question does not say yes to the next that comes up under it', async () => {
  const [{ WholeFolder }, { askWholeFolders, answerWholeFolders }, { I18nProvider }] = await Promise.all([import('../src/ui/components/whole-folder'), import('../src/ui/lib/whole-folder'), import('../src/ui/i18n')]);
  const place = page.document.createElement('div') as unknown as HTMLElement;
  page.document.body.append(place as never);
  const root = createRoot(place);
  const box = () => page.document.querySelector('[role="alertdialog"][data-state="open"]');
  /** `made`: when the person clicked, if the page hears of it later. */
  const yes = (made?: number) => act(async () => {
    const click = new page.Event('click', { bubbles: true, cancelable: true });
    if (made !== undefined) Object.defineProperty(click, 'timeStamp', { value: made });
    [...box()!.querySelectorAll('button')].at(-1)!.dispatchEvent(click);
    await rest();
  });
  const said: Record<string, boolean> = {};
  const ask = (name: string) => act(async () => { void askWholeFolders([name]).then((answer) => { said[name] = answer; }); await rest(); });
  try {
    await act(async () => { root.render(<I18nProvider><WholeFolder /></I18nProvider>); });
    await ask('Documents');
    await act(async () => { await Bun.sleep(520); });
    await ask('Desktop');
    await yes();
    expect([said, box()?.textContent?.includes('Desktop')]).toEqual([{ Documents: false }, true]);
    const early = performance.now();
    await act(async () => { await Bun.sleep(520); });
    await yes(early);
    expect([said, box() === null]).toEqual([{ Documents: false }, false]);
    await yes();
    expect([said, box() === null]).toEqual([{ Documents: false, Desktop: true }, true]);
  } finally {
    answerWholeFolders(false);
    await act(async () => { root.unmount(); });
    place.remove();
  }
});
