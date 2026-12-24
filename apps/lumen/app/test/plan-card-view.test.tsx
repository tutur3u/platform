import { expect, test } from 'bun:test';
import type { ThreadChanges } from '../src/chat-changes/types';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import type { PlanView } from '../src/plan-card/types';
import { browserPage, eventually, rest } from './browser-page';

const contacts = DEFAULT_COLLECTIONS.find(({ id }) => id === 'default-contacts')!;
const tasks = DEFAULT_COLLECTIONS.find(({ id }) => id === 'default-tasks')!;
const plan: PlanView = {
  id: 'plan', threadId: 'chat', turnId: 'turn', status: 'open', late: ['s6'], updatedAt: 1, repeats: [],
  records: { mai: { id: 'mai', collectionId: contacts.id, title: 'Mai Tran' }, other: { id: 'other', collectionId: contacts.id, title: 'Mai T.' } },
  fields: { [contacts.id]: contacts.fields, [tasks.id]: tasks.fields },
  left: [{ reason: 'value', recordId: 'mai', field: 'email' }, { reason: 'record' }, { reason: 'value', recordId: 'new:s2', field: 'due_date' }],
  steps: [
    { id: 's1', do: 'edit', recordId: 'mai', field: 'phone', before: '0999', after: '0901', source: { recordId: 'other', field: 'phone', version: 3 } },
    { id: 's2', do: 'add', collectionId: tasks.id, data: { title: 'Book the hotel', done: false }, of: 'answer' },
    { id: 's3', do: 'connect', from: 'new:s2', to: 'mai', label: '' },
    { id: 's4', do: 'edit', recordId: 'mai', field: 'note', before: 'Old', after: null, read: true },
    { id: 's5', do: 'edit', recordId: 'other', field: 'email', before: null, after: 'mai@example.com', unsure: true },
    { id: 's6', do: 'edit', recordId: 'other', field: 'organisation', before: 'Clinic', after: 'Harbour' },
  ],
};
let state: ThreadChanges;
let failure: { error: string; detail?: string } | null = null;
const calls: { path: string; body: { steps?: string[]; keep?: object } }[] = [];
const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path.endsWith('/threads/chat')) return Response.json(state);
  if (path.endsWith('/saved')) return Response.json([]);
  if (path.includes('/threads/chat/plans/plan/')) {
    const body = JSON.parse(String(init?.body));
    calls.push({ path: path.slice(path.indexOf('/plans/')), body });
    if (failure) return Response.json(failure, { status: 409 });
    const [now] = state.plans;
    const status = ({ apply: 'accepted', undo: 'undone', skip: 'skipped', show: 'open' } as const)[path.split('/').at(-1) as 'apply'];
    state = { ...state, plans: [{ ...now!, status, ...(body.keep && { kept: [{ id: 'hotel', collectionId: tasks.id, title: 'Book the hotel' }] }), updatedAt: now!.updatedAt + 1, late: [], left: [], steps: body.steps ? now!.steps.filter(({ id }) => body.steps.includes(id)) : now!.steps }] };
    return Response.json(state.plans[0]);
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
});

async function show(language: 'en' | 'vi' = 'en') {
  const [{ createRoot }, query, router, { ChatChanges }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-change-card'), import('../src/ui/i18n'),
  ]);
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['collections'], [contacts, tasks].map((item) => ({ ...item, count: 1, createdAt: 1, updatedAt: 1 })));
  client.setQueryDefaults(['collections'], { staleTime: Number.POSITIVE_INFINITY, enabled: false });
  const root = router.createRootRoute({ component: () => <ChatChanges turn={{ id: 'turn', createdAt: 1 }} threadId="chat" fresh /> });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  const button = (name: string) => [...element.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === name)!;
  const boxes = () => Object.fromEntries([...element.querySelectorAll('[role=checkbox]')].map((box) => [box.getAttribute('aria-label')!, `${box.getAttribute('aria-checked')}${box.hasAttribute('disabled') ? ' off' : ''}`]));
  return { element, button, boxes, text: () => element.querySelector('.change-area')?.textContent ?? '', close: async () => { app.unmount(); await rest(); client.clear(); } };
}
const start = () => { failure = null; state = { on: true, items: [], plans: [plan], notes: {}, reading: [] }; return show(); };

test('every step has a box, and only what the message clearly asks for and can be saved is chosen', async () => {
  const view = await start();
  try {
    await eventually(() => view.text().includes('Save these changes?'));
    expect(view.boxes()).toEqual({
      'Mai Tran, Phone: 0901': 'true', 'Mai Tran, Note: empty': 'true', 'Add to Tasks: Book the hotel': 'true', 'Connect Book the hotel and Mai Tran': 'true',
      'Mai T., Email: mai@example.com': 'false', 'Mai T., Organisation: Harbour': 'false off',
    });
    for (const line of ['From Mai T., Phone', 'Lumen’s suggestion. Check it before you save.', 'Lumen understood it this way.', 'your own words in this message do not clearly say it', 'has changed since', 'Mai Tran, Email: Neither your message nor a record says the value.', 'Book the hotel, Due date: Neither your message nor a record says the value.', 'It is not clear which record is meant.', 'Lumen saves this only when you press Save.'])
      expect(view.text()).toContain(line);
    view.button('Save 4 changes').click();
    await eventually(() => view.text().includes('4 changes saved'));
    expect(calls.at(-1)).toMatchObject({ path: '/plans/plan/apply', body: { updatedAt: 1, steps: ['s1', 's2', 's3', 's4'] } });
    expect(view.element.querySelectorAll('[role=checkbox]')).toHaveLength(0);
    expect(view.text()).toContain('Lumen’s suggestion');
    expect(view.text()).not.toContain('Check it before you save');
    view.button('Undo: 4 changes saved').click();
    await eventually(() => view.text().includes('4 changes taken back'));
  } finally { await view.close(); }
}, 60_000);

test('a step goes with the one it needs, and Save counts what is chosen', async () => {
  const view = await start();
  try {
    await eventually(() => Boolean(view.button('Save 4 changes')));
    view.button('Add to Tasks: Book the hotel').click();
    await eventually(() => Boolean(view.button('Save 2 changes')));
    expect(view.boxes()['Connect Book the hotel and Mai Tran']).toBe('false off');
    expect(view.text()).toContain('Only together with: Add to Tasks: Book the hotel');
    view.button('Mai T., Email: mai@example.com').click();
    await eventually(() => Boolean(view.button('Save 3 changes')));
    for (const name of ['Mai T., Email: mai@example.com', 'Mai Tran, Phone: 0901', 'Mai Tran, Note: empty']) view.button(name).click();
    await eventually(() => Boolean(view.button('Choose what to save')));
    expect(view.button('Choose what to save').hasAttribute('disabled')).toBe(true);
  } finally { await view.close(); }
}, 60_000);

test('the end of an event that moves along and a value of an earlier message are said on the card', async () => {
  failure = null;
  const events = DEFAULT_COLLECTIONS.find(({ id }) => id === 'default-events')!;
  state = { on: true, items: [], notes: {}, reading: [], plans: [{ ...plan, late: [], left: [], records: { fair: { id: 'fair', collectionId: events.id, title: 'Fair' } }, fields: { [events.id]: events.fields }, steps: [
    { id: 's1', do: 'edit', recordId: 'fair', field: 'start_date', before: '2027-01-10', after: '2027-01-12', of: 'message' }, { id: 's1e', do: 'edit', recordId: 'fair', field: 'end_date', before: '2027-01-11', after: '2027-01-13', with: 's1' }] }] };
  const view = await show();
  try {
    await eventually(() => view.text().includes('Save this change?'));
    expect(view.text()).toMatch(/End date.*13/);
    expect(view.text()).toContain('earlier message');
    expect(Object.keys(view.boxes())).toHaveLength(1);
  } finally { await view.close(); }
}, 60_000);

test('where the words of an answer come from: a file by its name, or that Lumen cannot say it, and never both that and a suggestion', async () => {
  const file = { id: 'letter', collectionId: 'mind-library', title: 'Letter.pdf' };
  const add = (id: string, title: string, more: object) => ({ id, do: 'add' as const, collectionId: tasks.id, data: { title }, of: 'answer' as const, ...more });
  for (const [language, from, unknown, suggested, read] of [['en', 'From Letter.pdf', 'From Lumen’s answer. Check where it comes from.', 'Lumen’s suggestion. Check it before you save.', 'It read: Letter.pdf, Mai Tran and 3 more'], ['vi', 'Lấy từ Letter.pdf', 'Lấy từ câu trả lời của Lumen. Hãy kiểm tra', 'Lumen gợi ý. Hãy kiểm tra trước khi lưu.', 'Lumen đã đọc: Letter.pdf, Mai Tran và 3 mục khác']] as const) {
    for (const [more, wanted] of [
      [{ unsure: true, origin: ['letter'] }, [true, false, false]], [{ unsure: true, origin: [null] }, [false, true, false]], [{ unsure: true, origin: ['letter', null] }, [true, true, false]], [{ unsure: true, origin: ['gone'] }, [false, true, false]],
      [{ sources: { details: { recordId: 'other', field: 'note', version: 1 } } }, [false, true, false]], [{}, [false, false, true]],
    ] as const) {
      failure = null;
      state = { on: true, items: [], notes: {}, reading: [], plans: [{ ...plan, late: [], left: [], read: { records: ['letter', 'gone', 'mai'], more: 3 }, records: { ...plan.records, letter: file, gone: null }, steps: [add('s1', 'Pay the rent', more)] } as never] };
      const view = await show(language);
      try {
        await eventually(() => view.text().includes('Pay the rent'));
        expect([language, more, [from, unknown, suggested].map((line) => view.text().includes(line))]).toEqual([language, more, [...wanted]]);
        // Where the place is known, what else was read says nothing.
        expect([language, more, view.text().includes(read), view.text().includes('not from your records')]).toEqual([language, more, wanted[1] || wanted[2], false]);
      } finally { await view.close(); }
    }
  }
}, 60_000);

test('a refused Undo names the record that is another one now, in both languages', async () => {
  for (const [language, line] of [['en', 'Mai Tran was changed again since'], ['vi', 'Mai Tran đã thay đổi thêm sau đó']] as const) {
    failure = { error: 'plan_changed', detail: 'Mai Tran' };
    state = { on: true, items: [], plans: [{ ...plan, status: 'accepted', late: [], left: [] }], notes: {}, reading: [] };
    const view = await show(language);
    try {
      await eventually(() => view.element.querySelectorAll('.plan-card').length === 1);
      [...view.element.querySelectorAll('button')].at(-1)!.click();
      await eventually(() => view.text().includes(line));
    } finally { await view.close(); }
  }
}, 60_000);

const none = { names: [], more: 0 };
for (const [language, says, press, stays] of [
  ['en', ['Something was added to Book the hotel since it was saved:', 'Connected with Linh, Bao, An, 2 more', 'Facts: Allergy: nuts', 'Changed: Status', 'can still be taken back: Due date', 'The other changes of this card are undone.'], 'Take back the rest', 'Kept, with what was added since: Book the hotel'],
  ['vi', ['Book the hotel đã được bổ sung thêm từ lúc lưu:', 'Liên kết với Linh, Bao, An, 2 mục nữa', 'Dữ kiện: Allergy: nuts', 'Đã thay đổi: Trạng thái', 'vẫn có thể hoàn tác: ', 'Các thay đổi khác trên thẻ này được hoàn tác.'], 'Hoàn tác phần còn lại', 'Được giữ lại cùng những gì đã bổ sung: Book the hotel'],
] as const) test(`${language}: Undo of a card with a new entry that got something since says what, and takes back the rest on a second press`, async () => {
  failure = null; state = { on: true, items: [], plans: [{ ...plan, status: 'accepted', late: [], left: [] }], notes: {}, reading: [] };
  const view = await show(language);
  const undo = () => [...view.element.querySelectorAll('button')].find((each) => each.getAttribute('aria-label'))!;
  try {
    await eventually(() => view.text().includes('Book the hotel'));
    failure = { error: 'chat_change_added', detail: JSON.stringify([{ recordId: 'hotel', title: 'Book the hotel', collectionId: tasks.id, connected: { names: ['Linh', 'Bao', 'An'], more: 2 }, mentioned: none, files: none, facts: { names: ['Allergy: nuts'], more: 0 }, changed: ['status'], back: ['due_date'] }]) };
    undo().click();
    await eventually(() => view.element.querySelectorAll('[role=alert]').length > 0);
    const said = view.element.querySelector('[role=alert]')!.textContent!;
    for (const line of says) expect(said).toContain(line);
    failure = null;
    await rest(600);
    view.button(press).click();
    await eventually(() => view.text().includes(stays));
    expect(calls.at(-1)).toEqual({ path: '/plans/plan/undo', body: { updatedAt: 1, keep: { hotel: ['due_date'] } } as never });
    expect(view.element.querySelectorAll('[role=alert]')).toHaveLength(0);
  } finally { await view.close(); }
}, 60_000);
