import { afterEach, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import type { AddedSince } from '../src/chat-changes/added-since';
import type { Plan } from '../src/plans/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

/** Undo of what was saved without a card, as a person sees it: what was added, and the one press that takes back only the values. */
const none = { names: [], more: 0 };
const entry: AddedSince = { recordId: 'task', title: 'Water the plants', collectionId: 'default-tasks', connected: none, mentioned: none, files: none, changed: [], facts: { names: ['Allergy: nuts'], more: 0 }, back: ['due_date'] };
const tasks = { id: 'default-tasks', name: 'Tasks', builtin: true, fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'due_date', label: 'Due', type: 'date' }] };
let added: AddedSince[] | null = null;
let sent: { path: string; body?: Record<string, unknown> }[] = [];
let captured: object = {};
let plan: Plan;
/** Refused while something was added, unless the person said what may go. */
const undo = (body: Record<string, unknown>, done: object) => added && !body.keep ? Response.json({ error: 'chat_change_added', detail: JSON.stringify(added) }, { status: 409 }) : Response.json(done);
const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  if (init?.method === 'POST') sent.push({ path, body });
  if (path === '/api/collections') return Response.json([tasks]);
  if (path === '/api/repeats/answers') return Response.json({ keys: [] });
  if (path === '/api/mind/capture') return Response.json(captured);
  if (path.endsWith('/bulk')) return Response.json([{ id: 'task', collectionId: 'default-tasks', data: {} }]);
  if (path.endsWith('/guidance/apply')) return Response.json({ undo: { do: 'task', task: 'task', link: 'link', keys: ['x'] } });
  if (path.startsWith('/api/studio/entries/')) return Response.json({ error: 'memory_changed' }, { status: 409 });
  if (path.endsWith('/undo-new') || path.endsWith('/guidance/undo')) return undo(body, { kept: Boolean(body.keep) });
  if (path === '/api/plans/chat') return Response.json([plan]);
  if (path === '/api/plans/chat/turns/turn') return undo(body, plan = { ...plan, status: added && !body.keep ? 'applied' : 'undone', result: { ...plan.result!, keptRecords: body.keep ? 1 : 0 } });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const text = () => page.document.body.textContent ?? '';
const buttons = (name: string) => [...page.document.querySelectorAll('button')].filter((each) => (each.getAttribute('aria-label') ?? each.textContent ?? '') === name);
const press = async (name: string) => { await eventually(() => buttons(name).length > 0); buttons(name).at(-1)!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }) as never); };
const undos = () => sent.filter(({ path, body }) => /undo/.test(path) || body?.action === 'undo');

let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });
async function show(content: () => ReactNode, language = 'en') {
  const [{ createRoot }, query, router, { I18nProvider }, { TooltipProvider }, { ThemedToaster }, { toast }] = await Promise.all([import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/components/themed-toaster'), import('@tuturuuu/ui/sonner')]);
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  sent = []; added = null;
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: content }), history: router.createMemoryHistory() });
  const app = createRoot(page.document.getElementById('root') as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /><ThemedToaster /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  stop = async () => { toast.dismiss(); app.unmount(); await rest(); client.clear(); };
}

/** Presses Undo with and without an addition. `where` ends the address of the last request. */
async function asked(where: string) {
  added = [entry];
  await press('Undo');
  await eventually(() => text().includes('Something was added to Water the plants since it was saved'));
  expect(text()).toContain('Facts: Allergy: nuts');
  await eventually(() => text().includes('can still be taken back: Due'));
  await press('Take back only these values');
  await eventually(() => text().includes('Undone in part'));
  expect(undos()).toHaveLength(2);
  expect(undos().at(-1)).toMatchObject({ body: { keep: { task: ['due_date'] } } });
  expect(undos().at(-1)!.path).toEndWith(where);
}

test('a repeating task offered under a message', async () => {
  const { ChatRepeat } = await import('../src/ui/components/chat-repeat');
  await show(() => <ChatRepeat threadId="chat" text="Water the plants every day" />);
  await press('Use it');
  await eventually(() => sent.some(({ path }) => path.endsWith('/bulk')));
  await asked('/records/task/undo-new');
  // Offered again, it would soon be there twice.
  expect(sent.filter(({ path, body }) => path === '/api/repeats/answers' && body?.restore)).toEqual([]);
}, 60_000);

test('a task added from Home', async () => {
  const { useStepActions } = await import('../src/ui/lib/use-step-actions');
  const Step = () => { const { apply } = useStepActions(); return <button type="button" onClick={() => apply('about', { do: 'task', title: 'Water the plants' }, 'Task added')}>Add it</button>; };
  await show(() => <Step />);
  await press('Add it');
  await asked('/records/about/guidance/undo');
  expect(undos().at(-1)!.body).toMatchObject({ do: 'task', task: 'task', link: 'link', keys: ['x'] });
}, 60_000);

test('the notice goes when something is deleted for good, as it names entries', async () => {
  const { sayKept } = await import('../src/ui/components/undo-kept');
  const { ApiError } = await import('../src/ui/api');
  const { forgetErased } = await import('../src/ui/lib/forget-erased');
  const { QueryClient } = await import('@tanstack/react-query');
  await show(() => <button type="button" onClick={() => sayKept(new ApiError('chat_change_added', JSON.stringify([entry])), () => {})}>Say it</button>);
  await press('Say it');
  await eventually(() => text().includes('Allergy: nuts'));
  await forgetErased(new QueryClient(), { stamp: 'new', records: ['gone'], chats: [] });
  await eventually(() => !text().includes('Allergy: nuts'));
}, 60_000);

test('a task suggested on a record', async () => {
  const { useGuidance } = await import('../src/ui/guidance-api');
  const Step = () => { const { apply } = useGuidance('about'); return <button type="button" onClick={() => apply({ do: 'task', title: 'Water the plants' }, 'Task added')}>Add it</button>; };
  await show(() => <Step />);
  await press('Add it');
  await asked('/records/about/guidance/undo');
}, 60_000);

const applied = (): Plan => ({ id: 'plan', turnId: 'turn', attempt: 1, revision: 2, provider: 'fixture', model: 'small', source: 'answer', status: 'applied',
  draft: { records: [{ ref: 'n1', collectionId: 'default-tasks', data: { title: 'Water the plants' } }, { ref: 'n2', collectionId: 'default-tasks', data: { title: 'Buy a can' } }], links: [] },
  result: { records: [{ ref: 'n1', id: 'task', updatedAt: 1 }, { ref: 'n2', id: 'can', updatedAt: 1 }], links: [] } });
for (const [language, words] of [
  ['en', { undo: 'Undo', since: 'Something was added to Water the plants', rest: 'Take back the rest', partly: 'Undone in part. Kept 1 records with what was added since' }],
  ['vi', { undo: 'Hoàn tác', since: 'Water the plants đã được bổ sung thêm', rest: 'Hoàn tác phần còn lại', partly: 'Đã hoàn tác một phần. Đã giữ 1 bản ghi cùng những gì đã bổ sung' }],
] as const) test(`${language}: records drafted from an answer`, async () => {
  const { PlanActions } = await import('../src/ui/components/plan-actions');
  plan = applied();
  const turn = { id: 'turn', question: 'What next?', answer: 'Water the plants.', createdAt: 1, sources: [] };
  await show(() => <PlanActions threadId="chat" turn={turn as never} onReply={() => {}} open={false} setOpen={() => {}} />, language);
  added = [entry];
  await press(words.undo);
  await eventually(() => text().includes(words.since));
  await press(words.rest);
  await eventually(() => text().includes(words.partly));
  expect(undos().map(({ body }) => body)).toEqual([{ action: 'undo', id: 'plan', revision: 2 }, { action: 'undo', keep: { task: ['due_date'] }, id: 'plan', revision: 2 }]);
}, 60_000);

test('the small window: Undo says what was added and offers the values, and another kind of it is not saved beside it', async () => {
  const { CaptureBubble } = await import('../src/ui/components/capture-bubble');
  const bubble = await import('../src/ui/bubble');
  const proto = (page as unknown as { HTMLElement: { prototype: Record<string, unknown> } }).HTMLElement.prototype;
  const before = { getBoundingClientRect: proto.getBoundingClientRect, focus: proto.focus };
  Object.assign(proto, { getBoundingClientRect: () => ({ top: 100, bottom: 150, left: 0, right: 0, width: 0, height: 50 }), focus() {} });
  await show(() => <CaptureBubble />);
  const captures = () => sent.filter(({ path }) => path === '/api/mind/capture').length;
  const save = async (words: string, saved: object) => {
    captured = saved;
    bubble.setBubbleDraft(words);
    await rest();
    page.document.querySelector('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true }) as never);
    await eventually(() => buttons('Undo').length > 0);
  };
  try {
    bubble.openBubble();
    await eventually(() => Boolean(page.document.querySelector('.chat-window')));
    const record = { kind: 'task', record: { id: 'task', title: 'Water the plants', collectionId: 'default-tasks' } };
    await save('todo: water the plants', record);
    added = [entry];
    await press('Make it a note');
    await eventually(() => text().includes('Something was added to Water the plants since it was saved'));
    expect(captures()).toBe(1);
    expect(undos()).toHaveLength(1);
    await press('Undo');
    await eventually(() => undos().length === 2);
    await press('Take back only these values');
    await eventually(() => text().includes('Undone in part. Kept, with what was added since: Water the plants'));
    expect(undos().map(({ path, body }) => [path, body?.keep])).toEqual([['/api/records/task/undo-new', undefined], ['/api/records/task/undo-new', undefined], ['/api/records/task/undo-new', { task: ['due_date'] }]]);
    // It was undone as far as it goes.
    expect(buttons('Undo')).toHaveLength(0);
    expect(buttons('Make it a note')).toHaveLength(0);

    added = null;
    await save('todo: buy a can', { kind: 'task', record: { id: 'can', title: 'Buy a can', collectionId: 'default-tasks' } });
    await press('Undo');
    await eventually(() => !text().includes('Buy a can'));

    await save('remember the kiln', { kind: 'memory', memoryId: 'm1' });
    await press('Undo');
    await eventually(() => text().includes('This memory was edited since it was saved, so it stays.'));
    expect(undos().at(-1)!.path).toBe('/api/studio/entries/m1/undo-new');
    expect(buttons('Undo').length).toBeGreaterThan(0);

    // What Undo said names other entries, so it goes when something is deleted for good.
    const { withoutErased } = await import('../src/ui/window-chat');
    const { items } = withoutErased({ items: [{ id: 'i', text: 'x', state: 'done', added: [entry], saved: record as never }] }, { stamp: '', records: ['gone'], chats: [] });
    expect(items[0]!.added).toBeUndefined();
  } finally { await stop?.(); stop = undefined; await clearWindow('none'); Object.assign(proto, before); }
}, 60_000);
