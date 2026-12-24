import { expect, test } from 'bun:test';
import type { ThreadChanges } from '../src/chat-changes/types';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import type { PlanView } from '../src/plan-card/types';
import { browserPage, eventually, rest } from './browser-page';

const contacts = DEFAULT_COLLECTIONS.find(({ id }) => id === 'default-contacts')!;
const places = { id: 'places', kind: 'dataset' as const, name: 'Places', fields: [{ key: 'name', label: 'Name', type: 'text' as const }] };
const plan: PlanView = {
  id: 'plan', threadId: 'chat', turnId: 'turn', status: 'open', late: [], updatedAt: 1, repeats: [], left: [], records: {}, fields: {}, steps: [],
  setup: {
    steps: [
      { id: 'd1', do: 'dataset', name: 'Suppliers', fields: [{ label: 'Name', type: 'text' }, { label: 'Contact', type: 'relation', target: contacts.id }, { label: 'State', type: 'choice', options: ['Open', 'Closed'], suggested: true }] },
      { id: 'd2', do: 'field', collectionId: 'places', field: { label: 'Website', type: 'text' }, unsure: true },
      { id: 'd3', do: 'field', collectionId: 'places', field: { label: 'Rating', type: 'number' } },
      { id: 'd4', do: 'removeField', collectionId: 'places', key: 'city', label: 'City' },
      { id: 'd5', do: 'retype', collectionId: 'places', key: 'size', from: { label: 'Size', type: 'text' }, field: { label: 'Size', type: 'number' } },
    ],
    seen: { d1: 'one', d2: 'two' }, late: ['d3'], names: { places: 'Places', [contacts.id]: contacts.name }, takes: ['d4', 'd5'], made: {}, counts: { d4: 2 }, fits: { d5: { total: 9, lost: 7, examples: [{ id: 'a', title: 'Office', value: 'quite big' }] } }, left: [{ reason: 'keeps', collectionId: contacts.id, label: 'Zalo' }, { reason: 'rest' }],
  },
};
let state: ThreadChanges;
const calls: object[] = [];
const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path.endsWith('/threads/chat')) return Response.json(state);
  if (path.endsWith('/saved')) return Response.json([]);
  if (path.endsWith('/plans/plan/apply')) {
    calls.push(JSON.parse(String(init?.body)));
    const [now] = state.plans;
    state = { ...state, plans: [{ ...now!, status: 'accepted', updatedAt: 2, setup: { steps: now!.setup!.steps.slice(0, 1), seen: {}, late: [], names: { places: 'Places' }, takes: [], left: [], counts: {}, fits: {}, made: { d1: 'places' } } }] };
    return Response.json(state.plans[0]);
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
});
async function show(language: 'en' | 'vi') {
  const [{ createRoot }, query, router, { ChatChanges }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-change-card'), import('../src/ui/i18n'),
  ]);
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  state = { on: true, items: [], plans: [plan], notes: {}, reading: [] };
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['collections'], [contacts, places].map((item) => ({ ...item, count: 1, createdAt: 1, updatedAt: 1 })));
  client.setQueryDefaults(['collections'], { staleTime: Number.POSITIVE_INFINITY, enabled: false });
  const root = router.createRootRoute({ component: () => <ChatChanges turn={{ id: 'turn', createdAt: 1 }} threadId="chat" fresh /> });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  const button = (name: string) => [...element.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === name)!;
  return { element, button, text: () => element.querySelector('.change-area')?.textContent ?? '', close: async () => { app.unmount(); await rest(); client.clear(); } };
}

test('a new dataset shows its fields and types, and Save says back what was shown', async () => {
  const view = await show('en');
  try {
    await eventually(() => Boolean(view.button('Save 1 change')));
    expect([...view.element.querySelector('.setup-fields')!.querySelectorAll('li')].map((line) => line.textContent)).toEqual(['NameText, names each entry', 'ContactLink to records: Contacts', 'StateChoice: Open, ClosedLumen’s suggestion']);
    expect([...view.element.querySelectorAll('[role=checkbox]')].map((box) => [box.getAttribute('aria-label'), box.getAttribute('aria-checked'), box.hasAttribute('disabled')])).toEqual([
      ['New dataset: Suppliers, with 3 fields: Name, Contact, State', 'true', false], ['New field in Places: Website, Text', 'false', false], ['New field in Places: Rating, Number', 'false', true], ['Remove a field from Places: City', 'false', false], ['Change the type of Size in Places: from “Text” to “Number”', 'false', false]]);
    for (const line of ['do not clearly say it', 'Your datasets have changed since', 'Contacts, Zalo: This built-in dataset keeps its name and the fields it has.', '2 entries say something here.', 'Not selected, because it takes something away.', '7 of 9 values do not fit and are emptied.', 'Officequite big', 'and 6 more', 'What else you asked for.']) expect(view.text()).toContain(line);
    view.button('New field in Places: Website, Text').click();
    await eventually(() => Boolean(view.button('Save 2 changes')));
    view.button('New field in Places: Website, Text').click();
    await eventually(() => Boolean(view.button('Save 1 change')));
    view.button('Save 1 change').click();
    await eventually(() => view.text().includes('Dataset created: Suppliers'));
    expect(calls).toEqual([{ updatedAt: 1, steps: ['d1'], seen: { d1: 'one' } }]);
    expect(Boolean(view.button('Open Places'))).toBe(true);
  } finally { await view.close(); }
}, 60_000);
test('the same in Vietnamese', async () => {
  const view = await show('vi');
  try {
    await eventually(() => view.text().includes('Bộ dữ liệu mới: Suppliers'));
    for (const line of ['tên của mỗi mục', 'Liên kết bản ghi: Liên hệ', 'Trường mới trong Places: Website', 'giữ nguyên tên và các trường đang có', '2 mục có ghi gì đó ở đây']) expect(view.text()).toContain(line);
  } finally { await view.close(); }
}, 60_000);
