import { afterAll, expect, test } from 'bun:test';
import { LIBRARY, PROFILES } from '../src/mind/types';
import { browserPage, eventually, rest } from './browser-page';

const node = (id: string) => ({ id, collectionId: 'notes', title: `Point ${id}`, degree: 1, updatedAt: 1 });
const edge = (source: string, target: string) => ({ source, target, field: 'text' });
const chain = (ids: string[]) => ({ nodes: ids.map(node), edges: ids.slice(1).map((id, at) => edge(ids[at]!, id)), truncated: false });
const IDS = ['a', 'b', 'c', 'd'];
let graph = chain(IDS);
let on = true;
let failing = false;
const sent: { path: string; body: { ref: string; change: object } }[] = [];
const page = browserPage(async (url, init) => {
  if (init?.method && init.method !== 'GET') {
    sent.push({ path: url.slice(url.indexOf('/api/')), body: JSON.parse(String(init.body)) });
    return failing ? Response.json({ error: 'chat_changes_off' }, { status: 403 }) : Response.json({ id: 'card' });
  }
  if (url.includes('/api/graph')) return Response.json(graph);
  if (url.includes('/chat-changes/settings')) return Response.json({ on });
  if (url.includes('/relationships/edges')) return Response.json({ edges: [] });
  if (url.includes('/api/collections')) return Response.json(['notes', LIBRARY, PROFILES].map((id) => ({ id, name: id, kind: 'dataset', fields: [{ key: 'text', label: 'Text', type: 'text' }] })));
  return Response.json({});
});

/** What other test files need back afterwards. */
const stood = new Map<string, PropertyDescriptor | undefined>();
afterAll(() => {
  for (const [name, found] of stood) {
    if (found) Object.defineProperty(globalThis, name, found);
    else Reflect.deleteProperty(globalThis, name);
  }
});

async function show() {
  graph = chain(IDS);
  const scrolls: ((seen: boolean) => void)[] = [];
  const stand = {
    CustomEvent: (page as unknown as Record<string, unknown>).CustomEvent, Event: (page as unknown as Record<string, unknown>).Event,
    Path2D: class { addPath() {} },
    IntersectionObserver: class { constructor(tell: (entries: { isIntersecting: boolean }[]) => void) { scrolls.push((isIntersecting) => tell([{ isIntersecting }])); } observe() {} disconnect() {} },
    ResizeObserver: class { constructor(private tell: (entries: { contentRect: object }[]) => void) {} observe() { setTimeout(() => this.tell([{ contentRect: { width: 600, height: 240 } }]), 1); } unobserve() {} disconnect() {} },
  };
  for (const [name, value] of Object.entries(stand)) { if (!stood.has(name)) stood.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); }
  Object.assign(page.document, { fonts: { ready: Promise.resolve() } });
  const [{ createRoot }, query, router, { AnswerGraph }, { I18nProvider }, { useInvalidate }, { ArtifactContext }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/answer-graph'), import('../src/ui/i18n'), import('../src/ui/queries'), import('../src/ui/components/artifact-frame'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  let held = 0;
  const artifacts = { hold: () => { held += 1; } };
  let invalidate = async (): Promise<unknown> => undefined;
  const turn = { id: 'turn', question: 'What is new?', sources: IDS.map((id) => ({ id, collectionId: 'notes', title: `Source ${id}` })) } as never;
  const Part = () => { invalidate = useInvalidate(); return <ArtifactContext value={artifacts}><AnswerGraph turn={turn} threadId="chat" onOpen={() => {}} /></ArtifactContext>; };
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: Part }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as never);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  const canvas = () => element.querySelector('[data-answer-graph] [role=application]');
  const send = (target: Element, type: string, more = {}) => target.dispatchEvent(Object.assign(new (page as unknown as { Event: typeof Event }).Event(type, { bubbles: true, cancelable: true }), more));
  // The map starts as a line, and nothing of it is there until somebody opens it.
  const line = () => element.querySelector('[data-artifact=map] .artifact-toggle');
  await eventually(() => line() !== null);
  expect(line()!.textContent).toContain('How these 4 records are linked');
  expect(line()!.getAttribute('aria-expanded')).toBe('false');
  expect(element.querySelector('[data-answer-graph]')).toBeNull();
  send(line()!, 'click');
  await eventually(() => scrolls.length > 0);
  return {
    element, canvas, held: () => held, scroll: (seen: boolean) => scrolls.at(-1)!(seen), again: () => invalidate(),
    caption: () => element.querySelector('figcaption')?.textContent ?? '',
    chosen: () => /Point ([abcd])/.exec(element.querySelector('figcaption')?.textContent ?? '')?.[1],
    press: async (...keys: string[]) => { for (const key of keys) { send(canvas()!, 'keydown', { key }); await rest(); } },
    escape: (target: Element) => send(target, 'keydown', { key: 'Escape' }),
    button: (name: string) => [...element.querySelectorAll('figcaption button')].find((each) => each.textContent === name),
    click: (target: Element | undefined) => send(target!, 'click'),
    type: async (value: string) => {
      const input = element.querySelector('figcaption input')! as unknown as Record<string, { onChange: (event: object) => void }>;
      input[Object.keys(input).find((key) => key.startsWith('__reactProps'))!]!.onChange({ target: { value } });
      await rest();
    },
    submit: async () => { send(element.querySelector('figcaption form')!, 'submit'); await rest(60); },
    close: async () => { app.unmount(); await rest(); client.clear(); },
  };
}

test('a map is drawn only while it is in sight, and a deleted record that was chosen leaves nothing behind', async () => {
  on = false;
  const view = await show();
  const { element } = view;
  expect(element.querySelector('[data-answer-graph]')).not.toBeNull();
  expect(view.canvas()).toBeNull();
  view.scroll(true);
  await eventually(() => view.canvas() !== null);
  await rest(60);
  await view.press('ArrowRight', 'Enter');
  await eventually(() => view.chosen() !== undefined);
  // With changes from chats off there is only what shows a record.
  expect(element.querySelectorAll('figcaption button').length).toBe(2);
  graph = chain(IDS.filter((id) => id !== view.chosen()));
  await view.again();
  await eventually(() => view.chosen() === undefined);
  expect(element.querySelector('[data-answer-graph]')!.getAttribute('data-answer-graph')).toBe('3');
  expect(element.querySelectorAll('figcaption button').length).toBe(1);
  view.scroll(false);
  await eventually(() => view.canvas() === null);
  expect(element.querySelector('[data-answer-graph]')).not.toBeNull();
  await view.close();
});

test('Connect and Add task send one change for one press, and only what the person chose', async () => {
  on = true;
  sent.length = 0;
  const view = await show();
  view.scroll(true);
  await eventually(() => view.canvas() !== null);
  await rest(60);
  await view.press('ArrowRight', 'Enter');
  await eventually(() => view.button('Connect') !== undefined);
  const from = view.chosen()!;
  view.click(view.button('Connect'));
  await eventually(() => view.caption().includes('Choose a second record'));
  // Choosing the same record again changes nothing, and there is nothing to send yet.
  await view.press('Enter');
  expect(view.element.querySelector('figcaption input')).toBeNull();
  await view.submit();
  expect(sent).toEqual([]);
  // Escape goes back to the buttons.
  view.escape(view.canvas()!);
  await eventually(() => view.button('Connect') !== undefined);
  expect(view.chosen()).toBe(from);
  view.click(view.button('Connect'));
  await rest();
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    if (!view.element.querySelector('figcaption input')) await view.press(key, 'Enter');
  }
  const to = [...view.caption().matchAll(/Point ([abcd])/g)].map(([, id]) => id).find((id) => id !== from)!;
  expect(IDS).toContain(to);
  await view.type('  works with ');
  failing = true;
  await view.submit();
  await eventually(() => view.element.querySelector('figcaption [role=alert]') !== null);
  await view.submit();
  await view.type('knows');
  failing = false;
  await view.submit();
  await eventually(() => view.button('Connect') !== undefined);
  expect(sent.map(({ body }) => body.change)).toEqual([{ do: 'connect', from, to, label: 'works with' }, { do: 'connect', from, to, label: 'works with' }, { do: 'connect', from, to, label: 'knows' }]);
  // The same press sent again is known by its number; other words are another press.
  expect(sent[1]!.body.ref).toBe(sent[0]!.body.ref);
  expect(sent[2]!.body.ref).not.toBe(sent[0]!.body.ref);
  sent.length = 0;
  view.click(view.button('Add task'));
  await rest();
  await view.submit();
  await view.type('   ');
  await view.submit();
  expect(sent).toEqual([]);
  const held = view.held();
  await view.type('Call the lab');
  await view.submit();
  await eventually(() => view.button('Add task') !== undefined);
  // The chat stops following its end, or the new card would leave the screen as the chat grows.
  expect(view.held()).toBe(held + 1);
  expect(sent.map(({ path, body }) => [path, body.change])).toEqual([['/api/chat-changes/threads/chat/turns/turn/act', { do: 'task', title: 'Call the lab', about: from }]]);
  await view.close();
});

test('a file that was read in and My profile have no Connect and Add task, and are no second record either', async () => {
  on = true;
  sent.length = 0;
  const view = await show();
  view.scroll(true);
  await eventually(() => view.canvas() !== null);
  await rest(60);
  await view.press('ArrowRight', 'Enter');
  await eventually(() => view.button('Connect') !== undefined);
  const from = view.chosen()!;
  const move = async (dataset: string, which: (id: string) => boolean) => {
    graph = { ...chain(IDS), nodes: IDS.map((id) => ({ ...node(id), collectionId: which(id) ? dataset : 'notes' })) };
    await view.again();
  };
  for (const dataset of [LIBRARY, PROFILES]) {
    await move(dataset, (id) => id === from);
    await eventually(() => view.button('Add task') === undefined);
    expect(view.button('Connect')).toBeUndefined();
    expect(view.button('Open')).toBeDefined();
    // Nothing it could be connected with: only a task is left.
    await move(dataset, (id) => id !== from);
    await eventually(() => view.button('Add task') !== undefined);
    expect(view.button('Connect')).toBeUndefined();
  }
  await move(LIBRARY, () => false);
  await eventually(() => view.button('Connect') !== undefined);
  view.click(view.button('Connect'));
  await rest();
  await move(LIBRARY, (id) => id !== from);
  await rest(60);
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) await view.press(key, 'Enter');
  expect(view.element.querySelector('figcaption input')).toBeNull();
  expect(sent).toEqual([]);
  await view.close();
});

test('the form shows the name a record has now, also when it changes meanwhile', async () => {
  on = true;
  const view = await show();
  view.scroll(true);
  await eventually(() => view.canvas() !== null);
  await rest(60);
  await view.press('ArrowRight', 'Enter');
  await eventually(() => view.button('Connect') !== undefined);
  const from = view.chosen()!;
  view.click(view.button('Connect'));
  await rest();
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    if (!view.element.querySelector('figcaption input')) await view.press(key, 'Enter');
  }
  const to = [...view.caption().matchAll(/Point ([abcd])/g)].map(([, id]) => id).find((id) => id !== from)!;
  expect(view.caption()).not.toContain('Source');
  graph = { ...chain(IDS), nodes: IDS.map((id) => ({ ...node(id), title: `Renamed ${id}` })) };
  await view.again();
  await eventually(() => view.caption().includes(`Renamed ${from}`) && view.caption().includes(`Renamed ${to}`));
  expect(view.caption()).not.toContain('Point');
  view.escape(view.canvas()!);
  await eventually(() => view.button('Add task') !== undefined);
  view.click(view.button('Add task'));
  await eventually(() => view.element.querySelector('figcaption input') !== null);
  expect(view.caption()).toContain(`Renamed ${from}`);
  await view.close();
});
