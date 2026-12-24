import { expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import type { AuditEvent } from '../src/audit/store';
import type { SavedPlan } from '../src/plan-card/types';
import { browserPage, eventually, rest } from './browser-page';

const event = (id: number, action: string, entity: string): AuditEvent => ({ id, ts: id, actor: 'user', action, entity, outcome: 'accepted', previousHash: '', hash: '' } as AuditEvent);
const events = [event(3, 'chat.change.saved', 'plan'), event(2, 'chat.change.saved', 'single'), event(1, 'chat.change.undone', 'older')];
const kept: SavedPlan = { id: 'plan', at: 1, steps: 3, records: ['Mai Tran', 'Mai T.', 'Write the report', 'Team lunch'].map((title, index) => ({ id: String(index), title })) };
let saved: SavedPlan[] = [];
let failure: object | null = null;
const undone: string[] = [];
let sent: unknown;
const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path.includes('/api/audit')) return Response.json({ events, checkpoint: null });
  if (path.endsWith('/saved')) return Response.json(saved);
  if (path.endsWith('/undo')) {
    undone.push(path.slice(path.indexOf('/saved/')));
    sent = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (failure) return Response.json(failure, { status: 409 });
    return Response.json(saved = []);
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
});

async function show(language: 'en' | 'vi', content: () => ReactNode) {
  const [{ createRoot }, query, router, { I18nProvider }] = await Promise.all([import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/i18n')]);
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: content }), history: router.createMemoryHistory() });
  const app = createRoot(page.document.getElementById('root') as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  const buttons = (name: string) => [...page.document.querySelectorAll('button')].filter((each) => (each.getAttribute('aria-label') ?? (each.hasAttribute('aria-expanded') ? '' : each.textContent) ?? '').includes(name));
  return { buttons, text: () => page.document.body.textContent ?? '', close: async () => { app.unmount(); await rest(); client.clear(); } };
}

for (const [language, line, button, changed] of [
  ['en', '3 changes in Mai Tran, Mai T., Write the report +1', 'Undo', 'Mai Tran was changed again since'],
  ['vi', '3 thay đổi trong Mai Tran, Mai T., Write the report +1', 'Hoàn tác', 'Mai Tran đã thay đổi thêm sau đó'],
] as const) {
  test(`${language}: the activity offers Undo for a saved plan without its chat, and says why when it cannot`, async () => {
    const { AuditView } = await import('../src/ui/components/insights-audit');
    saved = [kept]; failure = { error: 'plan_changed', detail: 'Mai Tran' }; undone.length = 0;
    const view = await show(language, () => <AuditView valid days={null} start={0} end={9} onData={() => {}} />);
    try {
      await eventually(() => view.text().includes(line));
      // The other lines have none, and nothing leads to a chat that is gone.
      expect(view.buttons(button)).toHaveLength(1);
      expect(view.buttons(language === 'en' ? 'Open the chat' : 'Mở cuộc trò chuyện')).toHaveLength(0);
      view.buttons(button)[0]!.click();
      await eventually(() => view.text().includes(changed));
      failure = null;
      view.buttons(button)[0]!.click();
      await eventually(() => view.buttons(button).length === 0);
      expect(undone).toEqual(['/saved/plan/undo', '/saved/plan/undo']);
    } finally { await view.close(); }
  }, 60_000);

  test(`${language}: Undo in the activity keeps a new entry that got something since, and says what`, async () => {
    const { AuditView } = await import('../src/ui/components/insights-audit');
    const none = { names: [], more: 0 };
    saved = [kept]; undone.length = 0;
    failure = { error: 'chat_change_added', detail: JSON.stringify([{ recordId: '2', title: 'Write the report', collectionId: 'default-tasks', connected: none, mentioned: none, files: none, facts: { names: ['Allergy: nuts'], more: 0 }, changed: [], back: [] }]) };
    const view = await show(language, () => <AuditView valid days={null} start={0} end={9} onData={() => {}} />);
    try {
      await eventually(() => view.text().includes(line));
      view.buttons(button)[0]!.click();
      await eventually(() => view.text().includes('Allergy: nuts'));
      expect(sent).toBeUndefined();
      failure = null;
      view.buttons(language === 'en' ? 'Take back the rest' : 'Hoàn tác phần còn lại')[0]!.click();
      await eventually(() => view.buttons(button).length === 0);
      expect(sent).toEqual({ keep: { 2: [] } });
    } finally { await view.close(); }
  }, 60_000);

  test(`${language}: before a clean-up it says how many saved plans can no longer be undone, and nothing when there are none`, async () => {
    const { UndoEnds } = await import('../src/ui/components/saved-plan');
    const says = language === 'en' ? 'can no longer be undone' : 'sẽ không hoàn tác được nữa';
    const view = await show(language, () => <><UndoEnds count={2} /><hr /><UndoEnds /></>);
    try {
      await eventually(() => view.text().includes(says));
      expect(page.document.querySelectorAll('[role=note]')).toHaveLength(1);
      expect(view.text()).toContain('2');
    } finally { await view.close(); }
  }, 60_000);
}
