import { afterAll, expect, test } from 'bun:test';
import type { ChangeItem, ThreadChanges } from '../src/chat-changes/types';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import { browserPage, eventually, rest } from './browser-page';

const contacts = DEFAULT_COLLECTIONS.find(({ id }) => id === 'default-contacts')!;
const tasks = DEFAULT_COLLECTIONS.find(({ id }) => id === 'default-tasks')!;
const events = DEFAULT_COLLECTIONS.find(({ id }) => id === 'default-events')!;
const mai = { id: 'mai', collectionId: contacts.id, title: 'Mai' };
const clinic = { id: 'clinic', collectionId: 'places', title: 'Harbour Clinic' };
const base: ChangeItem = {
  id: 'one', threadId: 'chat', turnId: 'turn', status: 'accepted', reason: null, ask: null, days: null, records: { mai, clinic }, hints: {}, added: {}, fields: { [contacts.id]: contacts.fields, [tasks.id]: tasks.fields }, open: mai,
  same: false, repeats: false, stale: false, old: [], updatedAt: 1,
  ops: [{ op: 'set', recordId: 'mai', fields: [{ key: 'organisation', before: 'Old Clinic', after: 'Harbour Clinic' }] }, { op: 'link', sourceId: 'mai', targetId: 'clinic', label: 'works at' }],
};
const WORKPLACE = 'Mai, Organisation: Harbour Clinic also connected with Harbour Clinic as "works at"';
let state: ThreadChanges = { on: true, plans: [], items: [], notes: {}, reading: [] };
const calls: { path: string; body: unknown }[] = [];
let failure = '';
let detail: string | undefined;
const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path.endsWith('/api/chat-changes/threads/chat')) return Response.json(state);
  if (path.includes('/api/chat-changes/threads/chat/items/')) {
    calls.push({ path: path.slice(path.indexOf('/items/')), body: JSON.parse(String(init?.body)) });
    if (failure) return Response.json({ error: failure, detail }, { status: 409 });
    const action = path.split('/').at(-1);
    const [item] = state.items;
    state = { ...state, items: [{ ...item!, ...(calls.at(-1)!.body as { keep?: object }).keep && { kept: true as const }, updatedAt: item!.updatedAt + 1, status: action === 'undo' ? 'undone' : action === 'skip' ? 'skipped' : 'accepted', ask: null }, ...state.items.slice(1)] };
    return Response.json(state.items[0]);
  }
  if (path.endsWith('/turns/turn/all')) {
    const body = JSON.parse(String(init?.body));
    calls.push({ path: '/all', body });
    if (failure) return Response.json({ error: failure }, { status: 409 });
    const sent = body.items.map(({ id }: { id: string }) => id);
    state = { ...state, items: state.items.map((item) => sent.includes(item.id) ? { ...item, updatedAt: item.updatedAt + 1, status: body.action === 'apply' ? 'accepted' : 'skipped' } : item) };
    return Response.json(state.items.filter((item) => sent.includes(item.id)));
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
});

// This page keeps no focus of its own: a button that goes away leaves it to the page, as in a browser.
let focused: { isConnected: boolean } | null = null;
const focus = (element: { isConnected: boolean }) => { focused = element; };
Object.defineProperty(page.document, 'activeElement', { get: () => focused?.isConnected ? focused : page.document.body });
// Every test file in one run shares these kinds of elements, so each gets its own way back.
for (const kind of new Set(['button', 'div', 'li', 'section'].map((tag) => Object.getPrototypeOf(page.document.createElement(tag)) as object))) {
  const before = Object.getOwnPropertyDescriptor(kind, 'focus');
  Object.assign(kind, { focus(this: { isConnected: boolean }) { focus(this); } });
  afterAll(() => { if (before) Object.defineProperty(kind, 'focus', before); else Reflect.deleteProperty(kind, 'focus'); });
}
// It also knows no way down to an element: here a click that is stopped on it does not arrive, as in a browser.
type Listener = (event: Event) => void;
const place = page.document.getElementById('root')! as unknown as { addEventListener: (type: string, listener: Listener, capture?: boolean) => void };
const listen = place.addEventListener.bind(place);
let down: Listener | undefined;
place.addEventListener = (type, listener, capture) => {
  if (type !== 'click') return listen(type, listener, capture);
  if (capture) { down = listener; return; }
  listen(type, (event) => {
    let stopped = false;
    event.stopPropagation = () => { stopped = true; };
    down?.(event);
    if (!stopped) listener(event);
  });
};

async function show(language: 'en' | 'vi' = 'en', fresh = true, known?: { data: ThreadChanges; at: number; answered: number }) {
  const [{ createRoot }, query, router, { ChatChanges }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-change-card'), import('../src/ui/i18n'),
  ]);
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['collections'], [contacts, tasks, events].map((item) => ({ ...item, count: 1, createdAt: 1, updatedAt: 1 })));
  client.setQueryDefaults(['collections'], { staleTime: Number.POSITIVE_INFINITY, enabled: false });
  // As in the app, where a list fetched a moment ago is not fetched again by itself.
  if (known) { client.setQueryDefaults(['chat-changes'], { staleTime: 60_000 }); client.setQueryData(['chat-changes', 'thread', 'chat'], known.data, { updatedAt: known.at }); }
  const turn = { id: 'turn', createdAt: known?.answered ?? 1, priorReceipts: [{ id: 'earlier', createdAt: 0 }] };
  const root = router.createRootRoute({ component: () => <ChatChanges turn={turn} threadId="chat" fresh={fresh} /> });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  const button = (name: string) => [...element.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === name);
  return { element, button, search: () => routes.state.location.search as object, again: () => client.invalidateQueries({ queryKey: ['chat-changes'] }), text: () => element.querySelector('.change-area')?.textContent ?? '', close: async () => { app.unmount(); await rest(); client.clear(); } };
}

test('a saved change says what it was and is, once, with Open and Undo', async () => {
  state = { on: true, plans: [], items: [base], notes: {}, reading: [] };
  const view = await show();
  try {
    await eventually(() => view.text().includes('Harbour Clinic'));
    const line = view.element.querySelector('.change-lines')!.textContent;
    expect(line).toBe('MaiOrganisationbeforeOld ClinicnowHarbour Clinicalso connected with Harbour Clinic as "works at"');
    expect(view.button('Open Mai')).toBeDefined();
    expect(view.element.querySelector('[role=status]')!.textContent).toBe(`Saved ${WORKPLACE}`);
    view.button(`Undo: ${WORKPLACE}`)!.click();
    await eventually(() => view.text().includes('Undone'));
    expect(calls.at(-1)).toEqual({ path: '/items/one/undo', body: { updatedAt: 1 } });
    expect(view.button('Open Mai')).toBeUndefined();
  } finally { await view.close(); }
}, 60_000);

test('a change that was saved without a press says so, in both languages, and one that was pressed does not', async () => {
  for (const [language, line] of [['en', 'Saved right away, as you wrote it.'], ['vi', 'Đã lưu ngay, đúng như bạn viết.']] as const) for (const atOnce of [true, false]) {
    state = { on: true, plans: [], items: [{ ...base, ...(atOnce && { atOnce }) }], notes: {}, reading: [] };
    const view = await show(language);
    try {
      await eventually(() => view.text().includes('Harbour Clinic'));
      expect(view.text().includes(line)).toBe(atOnce);
      expect(view.element.querySelectorAll('.change-area button').length).toBeGreaterThan(1);
    } finally { await view.close(); }
  }
}, 60_000);

test('an undo that is refused says why and leaves the change as saved', async () => {
  state = { on: true, plans: [], items: [base], notes: {}, reading: [] };
  failure = 'chat_change_changed';
  const view = await show();
  try {
    await eventually(() => Boolean(view.button('Open Mai')));
    view.button(`Undo: ${WORKPLACE}`)!.click();
    await eventually(() => Boolean(view.element.querySelector('[role=alert]')));
    expect(view.element.querySelector('[role=alert]')!.textContent).toBe('This was changed again since, so nothing was undone. Open the record to edit it.');
    expect(view.element.querySelector('[data-state=saved]')).not.toBeNull();
  } finally { failure = ''; await view.close(); }
}, 60_000);

test('Undo of a new entry that got something since: what it is, one press that keeps it, or only the reason when nothing can go', async () => {
  const item: ChangeItem = { ...base, ops: [{ op: 'create', collectionId: contacts.id, data: { name: 'Mai', phone: '555 0100' } }] };
  const none = { names: [], more: 0 };
  const entry = { recordId: 'mai', title: 'Mai', collectionId: contacts.id, connected: none, mentioned: { names: ['First visit'], more: 0 }, files: none, facts: none, changed: [], back: ['phone'] };
  for (const [back, line, offers] of [[['phone'], 'Only the saved values are emptied.', true], [[], 'You can open it to edit or delete it.', false]] as const) {
    state = { on: true, plans: [], items: [item], notes: {}, reading: [] };
    failure = 'chat_change_added'; detail = JSON.stringify([{ ...entry, back }]);
    const view = await show();
    try {
      await eventually(() => Boolean(view.button('Open Mai')));
      [...view.element.querySelectorAll('button')].find((each) => each.getAttribute('aria-label')?.startsWith('Undo: '))!.click();
      await eventually(() => Boolean(view.element.querySelector('[role=alert]')?.textContent?.includes(line)));
      expect(view.element.querySelector('[role=alert]')!.textContent).toContain('Something was added to Mai since it was saved:Named in First visit');
      expect(view.button('Take back only these values') !== undefined).toBe(offers);
      if (!offers) continue;
      failure = '';
      await rest(600);
      view.button('Take back only these values')!.click();
      await eventually(() => view.text().includes('Undone'));
      expect(calls.at(-1)).toEqual({ path: '/items/one/undo', body: { updatedAt: 1, keep: { mai: ['phone'] } } });
      expect(view.text()).toContain('Undone in part');
      expect(view.text()).toContain('Kept, with what was added since: Mai');
      expect(view.button('Open Mai') !== undefined).toBe(true);
    } finally { failure = ''; detail = undefined; await view.close(); }
  }
}, 60_000);

test('a card shows the change, what to look at and Save, and is never worded as done', async () => {
  state = { on: true, plans: [], reading: [], notes: {}, items: [{ ...base, status: 'open', reason: 'unsure', ops: [{ op: 'create', collectionId: tasks.id, data: { title: 'Call the dentist', due_date: '2026-12-25' } }], records: {}, open: null }] };
  const view = await show();
  try {
    await eventually(() => view.text().includes('dentist'));
    expect(view.text()).toContain('Add to Tasks: Call the dentist');
    expect(view.text()).toContain('Your message does not say this for certain.');
    expect(view.text()).not.toMatch(/Added|Saved|Connected/);
    [...view.element.querySelectorAll('button')].find((each) => each.textContent === 'Save')!.click();
    await eventually(() => view.text().includes('Added to Tasks'));
    expect(calls.at(-1)!.path).toBe('/items/one/apply');
    // The pressed button is gone, so the keyboard goes on with the card. A second Enter there presses nothing.
    await eventually(() => page.document.activeElement?.getAttribute('data-change-item') === 'one');
  } finally { await view.close(); }
}, 60_000);

test('two people of one name are told apart with what each says now, and the pick is sent', async () => {
  const other = { ...mai, id: 'other', title: 'Mai Le' };
  state = { on: true, plans: [], reading: [], notes: {}, items: [{ ...base, status: 'open', ask: { name: 'Mai', options: ['mai', 'other'], before: { mai: { phone: null }, other: { phone: '0999 888 777' } } }, records: { mai, other, clinic }, hints: { mai: 'City Lab', other: '' },
    ops: [{ op: 'set', recordId: '?', fields: [{ key: 'phone', before: null, after: '0903 123 456' }] }] }] };
  const view = await show('vi');
  try {
    await eventually(() => view.text().includes('Bạn muốn nói Mai nào?'));
    expect(view.text()).toContain('Điện thoại');
    const options = [...view.element.querySelectorAll('.change-option')];
    expect(options.map(({ textContent }) => textContent)).toEqual(['Lưu cho MaiCity Lab', 'Lưu cho Mai LeLiên hệThay thế 0999 888 777']);
    (options[1] as unknown as HTMLButtonElement).click();
    await eventually(() => view.text().includes('0903 123 456') && !view.element.querySelector('.change-option'));
    expect(calls.at(-1)).toEqual({ path: '/items/one/apply', body: { choice: 'other', updatedAt: 1 } });
  } finally { await view.close(); }
}, 60_000);

test('several changes stand in one card, each with its own Save, and one press saves the rest', async () => {
  const open = (id: string, after: string, extra: Partial<ChangeItem> = {}): ChangeItem => ({ ...base, id, status: 'open', ops: [{ op: 'set', recordId: 'mai', fields: [{ key: 'phone', before: '0999', after }] }], ...extra });
  state = { on: true, plans: [], reading: [], notes: {}, items: [open('one', '0901'), open('two', '0902', { reason: 'unsure' }), open('three', '0903'), open('four', '0904', { stale: true })] };
  const view = await show();
  try {
    await eventually(() => view.text().includes('Save these 3 changes?'));
    const card = view.element.querySelector('.change-card')!;
    expect([...card.querySelectorAll('[data-change-item]')].map((each) => each.getAttribute('data-change-item'))).toEqual(['one', 'two', 'three']);
    expect(card.textContent).toContain('MaiContacts · Phonebefore0999now0902Your message does not say this for certain.');
    // Every button says what it is for, and the first ones in the order of the keyboard are those for all.
    expect([...card.querySelectorAll('button')].map((each) => each.getAttribute('aria-label') ?? each.textContent).slice(0, 4)).toEqual(['Save all', 'Not now, for all of them', 'Save: Mai, Contacts · Phone: 0901', 'Not now: Mai, Contacts · Phone: 0901']);
    view.button('Save: Mai, Contacts · Phone: 0901')!.click();
    await eventually(() => view.text().includes('Save these 2 changes?'));
    expect(calls.at(-1)).toEqual({ path: '/items/one/apply', body: { updatedAt: 1 } });
    failure = 'record_changed';
    view.button('Save all')!.click();
    await eventually(() => Boolean(view.element.querySelector('[role=alert]')));
    failure = '';
    view.button('Save all')!.focus();
    view.button('Save all')!.click();
    await eventually(() => view.element.querySelectorAll('[data-state=saved]').length === 3);
    expect(calls.at(-1)).toEqual({ path: '/all', body: { action: 'apply', items: [{ id: 'two', updatedAt: 1 }, { id: 'three', updatedAt: 1 }] } });
    await eventually(() => page.document.activeElement?.getAttribute('data-change-item') === 'two');
    // A card that can no longer be saved offers only to put it away.
    expect([...view.element.querySelectorAll('[data-change-item=four] button')].map(({ textContent }) => textContent)).toEqual(['Not now']);
  } finally { failure = ''; await view.close(); }
}, 60_000);

test('a day that can be two has one button for each, written out, and no Save of its own', async () => {
  const option = (start: string, end: string) => [{ key: 'start_date', before: '2027-01-08', after: start }, { key: 'end_date', before: '2027-01-10', after: end }];
  state = { on: true, plans: [], reading: [], notes: {}, items: [{ ...base, id: 'two', status: 'open', ops: [{ op: 'set', recordId: 'mai', fields: [{ key: 'phone', before: '0999', after: '0901' }] }] }, { ...base, status: 'open', records: { fair: { id: 'fair', collectionId: events.id, title: 'Winter fair' } }, fields: { [events.id]: events.fields },
    ops: [{ op: 'set', recordId: 'fair', fields: [{ key: 'start_date', before: '2027-01-08', after: null }] }], days: { said: '02/03/2027', options: [option('2027-02-03', '2027-02-05'), option('2027-03-02', '2027-03-04')] } }] };
  const view = await show();
  try {
    await eventually(() => view.text().includes('Which day is 02/03/2027?'));
    expect(view.element.querySelector('[data-change-item=one] .change-lines')!.textContent).toMatch(/^Winter fairEvents · .*2027.*now02\/03\/2027$/);
    // Save all would not know which day.
    expect(view.text()).not.toContain('Save all');
    const buttons = [...view.element.querySelectorAll('[data-change-item=one] button')].map((each) => each.textContent!);
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toMatch(/^Save 3 Feb 2027.*End date: 5 Feb 2027/);
    expect(buttons[1]).toMatch(/^Save 2 Mar 2027.*End date: 4 Mar 2027/);
    [...view.element.querySelectorAll('button')].filter((each) => each.closest('[data-change-item=one]'))[1]!.click();
    await eventually(() => Boolean(view.element.querySelector('[data-state=saved]')));
    expect(calls.at(-1)).toEqual({ path: '/items/one/apply', body: { choice: '2027-03-02', updatedAt: 1 } });
  } finally { await view.close(); }
}, 60_000);

test('a card that waits says that the answer above saves nothing, once and only then', async () => {
  const line = 'The answer above cannot save anything, whatever it says.';
  const open = (id: string, extra: Partial<ChangeItem> = {}): ChangeItem => ({ ...base, id, status: 'open', ops: [{ op: 'set', recordId: 'mai', fields: [{ key: 'phone', before: '0999', after: id }] }], ...extra });
  for (const [items, times, claim] of [[[open('one'), open('two')], 1, false], [[open('one', { stale: true })], 0, true], [[base], 0, false], [[], 0, true]] as const) {
    state = { on: true, plans: [], reading: [], notes: claim || items.length > 1 ? { turn: 'claim' } : {}, items: [...items] };
    const view = await show();
    try {
      await eventually(() => Boolean(view.element.querySelector('[data-chat-changes]')) && (items.length > 0 || view.text().includes('whatever the answer says')));
      expect([view.text().split(line).length - 1, view.text().includes('Nothing was saved from this message')]).toEqual([times, claim]);
      // It stands before the cards, right under the answer.
      if (times) expect(view.element.querySelector('.change-card')!.previousElementSibling?.textContent).toContain(line);
    } finally { await view.close(); }
  }
}, 60_000);

test('the former employer, notes and an earlier version of the message each have their line', async () => {
  const old = { id: 'link', updatedAt: 1, label: 'works at', record: { id: 'old', collectionId: 'places', title: 'Old Clinic' }, ended: false };
  state = { on: true, plans: [], reading: [], notes: { turn: 'claim' }, items: [{ ...base, old: [old] }, { ...base, id: 'two', turnId: 'earlier' }, { ...base, id: 'three', turnId: 'elsewhere' }] };
  const view = await show('en', false);
  try {
    await eventually(() => view.text().includes('still connected'));
    expect(view.text()).toContain('Mai is still connected to Old Clinic as "works at".');
    expect(view.text()).toContain('Nothing was saved from this message, whatever the answer says.');
    expect(view.text()).toContain('From an earlier version of this message');
    expect(view.element.querySelectorAll('.change-card')).toHaveLength(2);
    // Opening an old chat reads nothing out.
    expect(view.element.querySelector('[role=status]')!.textContent).toBe('');
    view.button('End this connection')!.click();
    await eventually(() => calls.at(-1)!.path.endsWith('/end'));
    expect(calls.at(-1)!.body).toEqual({ connection: { id: 'link', updatedAt: 1 }, updatedAt: 1 });
  } finally { await view.close(); }
}, 60_000);

test('a message that the cost limit kept from being checked has one line, with the way to the limit', async () => {
  for (const [language, line, open] of [['en', 'Not checked for changes because of the cost limit per day.', 'Open the limit'], ['vi', 'Chưa kiểm tra thay đổi vì giới hạn chi phí mỗi ngày.', 'Mở giới hạn']] as const) {
    state = { on: true, plans: [], reading: [], notes: { turn: 'limit' }, items: [] };
    const view = await show(language);
    try {
      await eventually(() => view.text().includes(line));
      view.button(open)!.click();
      await eventually(() => 'settingsTab' in view.search());
      expect(view.search()).toEqual({ settingsTab: 'autopilot' });
    } finally { await view.close(); }
  }
}, 60_000);

test('the card of a new answer comes although the chat was read a moment before', async () => {
  state = { on: true, plans: [], items: [base], notes: {}, reading: [] };
  const now = Date.now();
  const view = await show('en', true, { data: { on: true, plans: [], items: [], notes: {}, reading: [] }, at: now - 2000, answered: now - 1000 });
  try { await eventually(() => view.text().includes('Harbour Clinic')); } finally { await view.close(); }
}, 60_000);

test('a card that another window changed is not saved by a second Enter, and a refused press says why', async () => {
  const add: ChangeItem = { ...base, status: 'open', records: {}, open: null, ops: [{ op: 'create', collectionId: contacts.id, data: { name: 'Hoa', phone: '0903 123 456' } }] };
  state = { on: true, plans: [], reading: [], notes: {}, items: [add] };
  const view = await show();
  const count = calls.length;
  try {
    await eventually(() => view.text().includes('Add to Contacts: Hoa'));
    const save = [...view.element.querySelectorAll('button')].find((each) => each.textContent === 'Save')!;
    save.focus();
    failure = 'learning_stale';
    save.click();
    // The answer to the press is the card as it is now: Hoa was added by hand meanwhile, so Save would replace her number.
    state = { ...state, items: [{ ...add, updatedAt: 2, reason: 'there', records: { hoa: { ...mai, id: 'hoa', title: 'Hoa' } }, ops: [{ op: 'set', recordId: 'hoa', fields: [{ key: 'phone', before: '0999 888 777', after: '0903 123 456' }] }] }] };
    await eventually(() => view.text().includes('0999 888 777'));
    expect(view.element.querySelector('[role=alert]')!.textContent).toBe('This changed in the meantime, so nothing was saved. Look at it again.');
    expect(calls.at(-1)!.body).toEqual({ updatedAt: 1 });
    // The focus is on the card, where Enter does nothing.
    await eventually(() => page.document.activeElement?.getAttribute('data-change-item') === 'one');
    expect(page.document.activeElement?.tagName).toBe('DIV');
    expect(calls.length).toBe(count + 1);
  } finally { failure = ''; await view.close(); }
}, 60_000);

test('a card that another window changes takes the focus from its own button and leaves it on every other one', async () => {
  const open = (id: string, after: string): ChangeItem => ({ ...base, id, status: 'open', ops: [{ op: 'set', recordId: 'mai', fields: [{ key: 'phone', before: '0999', after }] }] });
  state = { on: true, plans: [], reading: [], notes: {}, items: [open('one', '0901'), open('two', '0902')] };
  const view = await show();
  const holds = () => page.document.activeElement?.closest('[data-change-item]')?.getAttribute('data-change-item');
  try {
    await eventually(() => view.text().includes('Save these 2 changes?'));
    view.button('Save: Mai, Contacts · Phone: 0901')!.focus();
    state = { ...state, items: [state.items[0]!, { ...open('two', '0903'), updatedAt: 2 }] };
    await view.again();
    await eventually(() => view.text().includes('0903'));
    expect([holds(), page.document.activeElement?.tagName]).toEqual(['one', 'BUTTON']);
    state = { ...state, items: [{ ...open('one', '0904'), updatedAt: 2 }, state.items[1]!] };
    await view.again();
    await eventually(() => view.text().includes('0904') && page.document.activeElement?.tagName === 'LI');
    expect(holds()).toBe('one');
  } finally { await view.close(); }
}, 60_000);

test('the second click of a double click and one that comes while the cards move press nothing', async () => {
  const open = (id: string, after: string): ChangeItem => ({ ...base, id, status: 'open', ops: [{ op: 'set', recordId: 'mai', fields: [{ key: 'phone', before: '0999', after }] }] });
  state = { on: true, plans: [], reading: [], notes: {}, items: [open('one', '0901'), open('two', '0902'), open('three', '0903')] };
  const view = await show();
  const click = (name: string, detail: number) => { const event = new page.window.Event('click', { bubbles: true, cancelable: true }); Object.assign(event, { detail }); view.button(name)!.dispatchEvent(event as unknown as Event); };
  const count = calls.length;
  try {
    await eventually(() => view.text().includes('Save these 3 changes?'));
    await Bun.sleep(600);
    click('Save: Mai, Contacts · Phone: 0901', 1);
    await eventually(() => view.text().includes('Save these 2 changes?'));
    // Save of the next card stands where the first one was.
    click('Save: Mai, Contacts · Phone: 0902', 2);
    click('Save: Mai, Contacts · Phone: 0902', 1);
    await Bun.sleep(50);
    expect(calls.length).toBe(count + 1);
    await Bun.sleep(600);
    click('Save: Mai, Contacts · Phone: 0902', 1);
    await eventually(() => calls.length === count + 2);
    expect(calls.at(-1)!.path).toBe('/items/two/apply');
  } finally { await view.close(); }
}, 60_000);

test('everything that Save writes is on the card: yes and no, the connection to a workplace and the next day of a repeating task', async () => {
  const members = { ...contacts, id: 'members', fields: [{ key: 'name', label: 'Name', type: 'text' as const }, { key: 'newsletter', label: 'Newsletter', type: 'boolean' as const }, { key: 'paid', label: 'Paid', type: 'boolean' as const }] };
  state = { on: true, plans: [], reading: [], notes: {}, items: [
    { ...base, id: 'one', status: 'open', fields: { members: members.fields }, records: {}, open: null, ops: [{ op: 'create', collectionId: 'members', data: { name: 'Desk', newsletter: true, paid: false } }] },
    { ...base, id: 'two', status: 'open', records: { clinic: { ...clinic, title: 'Harbour Clinic' } }, open: null, ops: [{ op: 'create', collectionId: contacts.id, data: { name: 'Hoa', organisation: 'Harbour Clinic' } }, { op: 'link', sourceId: '?', targetId: 'clinic', label: 'works at' }] },
    { ...base, id: 'three', status: 'open', repeats: true, records: { task: { id: 'task', collectionId: tasks.id, title: 'Water plants' } }, ops: [{ op: 'set', recordId: 'task', fields: [{ key: 'done', before: false, after: true }] }] },
  ] };
  const view = await show();
  try {
    await eventually(() => view.text().includes('Water plants'));
    const line = (id: string) => view.element.querySelector(`[data-change-item=${id}] .change-text`)!.textContent!;
    expect(line('one')).toMatch(/Newsletter: Yes · Paid: No/);
    expect(line('two')).toContain('Organisation: Harbour Clinic · also connected with Harbour Clinic as "works at"');
    expect(line('three')).toContain('This task repeats, so it goes on to its next day.');
  } finally { await view.close(); }
}, 60_000);

test('people of one name are never two buttons with the same words, and everybody can be reached', async () => {
  const lan = Array.from({ length: 8 }, (_, index) => ({ ...mai, id: `lan${index}`, title: 'Lan' }));
  const others = [{ ...mai, id: 'other', title: 'Lan Vu' }];
  const ids = lan.map(({ id }) => id);
  const item: ChangeItem = { ...base, status: 'open', ask: { name: 'Lan', options: ids, before: {}, more: 3, others: ['other', 'gone'] }, records: Object.fromEntries([...lan, ...others].map((each) => [each.id, each])),
    // The first says something of its own. The last two were added in the same moment.
    hints: { lan0: 'City Lab' }, added: Object.fromEntries(ids.map((id, index) => [id, 1_766_000_000_000 + Math.min(index, 6) * 90_000])), ops: [{ op: 'set', recordId: '?', fields: [{ key: 'phone', before: null, after: '0903 123 456' }] }] };
  state = { on: true, plans: [], reading: [], notes: {}, items: [item] };
  const view = await show();
  try {
    await eventually(() => view.text().includes('Which Lan do you mean?'));
    const said = () => [...view.element.querySelectorAll('.change-option')].map(({ textContent }) => textContent!);
    expect(said()).toHaveLength(6);
    expect(said()[0]).toBe('Save for LanCity Lab');
    expect(said()[1]).toMatch(/^Save for LanContacts · added .*2025/);
    expect(view.text()).toContain('3 more have this name. Write the full name in a new message to get them.');
    expect(view.text()).toContain('Also fits the name, but cannot be picked on this card: Lan Vu (Contacts)');
    expect(view.text()).toContain('Lumen cannot tell some of these apart.');
    view.button('Show 2 more')!.click();
    await eventually(() => said().length === 8);
    expect(new Set(said()).size).toBe(7);
    expect(view.button('Show fewer')!.getAttribute('aria-expanded')).toBe('true');
  } finally { await view.close(); }
  // With different days, nothing has to be said about it.
  state = { ...state, items: [{ ...item, added: Object.fromEntries(ids.map((id, index) => [id, 1_766_000_000_000 + index * 90_000])) }] };
  const again = await show();
  try {
    await eventually(() => again.text().includes('Which Lan do you mean?'));
    expect(again.text()).not.toContain('cannot tell');
  } finally { await again.close(); }
}, 60_000);
