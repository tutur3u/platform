import { expect, test } from 'bun:test';
import type { ChangeSettings } from '../src/ui/chat-changes-api';
import { browserPage, eventually, rest } from './browser-page';

let state: ChangeSettings = { on: true, atOnce: false };
const sent: unknown[] = [];
const page = browserPage(async (url, init) => {
  if (!String(url).endsWith('/api/chat-changes/settings')) return Response.json({ error: 'not_found' }, { status: 404 });
  if (init?.method === 'PUT') { const body = JSON.parse(String(init.body)); sent.push(body); state = { ...state, ...body }; }
  return Response.json(state);
});

test('small changes at once have a switch of their own, which rests while changes from chat are off', async () => {
  const [{ createRoot }, query, { ChatChangesSetting }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/chat-changes-setting'), import('../src/ui/i18n'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><ChatChangesSetting /></query.QueryClientProvider></I18nProvider>);
  const at = (index: number) => element.querySelectorAll('[role=switch]')[index] as unknown as HTMLButtonElement;
  const is = (index: number) => at(index).getAttribute('aria-checked');
  try {
    await eventually(() => element.querySelectorAll('[role=switch]').length === 2 && is(0) === 'true');
    expect([at(1).getAttribute('aria-label'), is(1)]).toEqual(['Do small changes at once, with Undo', 'false']);
    at(1).click();
    await eventually(() => is(1) === 'true' && state.atOnce);
    await eventually(() => !at(0).hasAttribute('disabled'));
    at(0).click();
    await eventually(() => is(0) === 'false' && is(1) === 'false' && at(1).hasAttribute('disabled'));
    // Each switch sends its own setting only. The other keeps what was chosen.
    expect(sent).toEqual([{ atOnce: true }, { on: false }]);
    expect(state).toEqual({ on: false, atOnce: true });
  } finally { app.unmount(); await rest(); client.clear(); }
}, 60_000);
