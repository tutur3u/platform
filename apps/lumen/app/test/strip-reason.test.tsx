import { expect, test } from 'bun:test';
import type { WorkJob } from '../src/work/types';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage(() => new Promise<Response>(() => {}));

test('the strip on top says a reason and what to do in few words, and all of it in its hint', async () => {
  const [{ createRoot }, query, { StatusStrip }, { I18nProvider }, { workQuery }, { mindStatusQuery }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/routes/explorer/status-strip'), import('../src/ui/i18n'), import('../src/ui/work-api'), import('../src/ui/mind-api'),
  ]);
  const show = async (language: string, job: WorkJob) => {
    Object.defineProperty(navigator, 'language', { value: language, configurable: true });
    const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
    client.setQueryData(workQuery.queryKey, { jobs: [job], files: { read: 3, unread: 0 } });
    client.setQueryData(mindStatusQuery.queryKey, { phase: 'idle', done: 0, total: 0, lastPass: null, nextPassAt: null, settings: { running: true }, ai: { state: 'waiting' } } as never);
    const element = page.document.body.appendChild(page.document.createElement('div')) as unknown as HTMLElement;
    const app = createRoot(element);
    app.render(<I18nProvider><query.QueryClientProvider client={client}><StatusStrip open={false} onOpenChange={() => {}} /></query.QueryClientProvider></I18nProvider>);
    const strip = () => element.querySelector('button[aria-haspopup]');
    try {
      await eventually(() => Boolean(strip()?.getAttribute('title')));
      return [strip()!.textContent, strip()!.getAttribute('title')!];
    } finally { app.unmount(); await rest(); client.clear(); element.remove(); }
  };
  const limit = { id: 'think', kind: 'questions', state: 'waiting', why: 'limit' } as const;
  const [said, hint] = await show('en', limit);
  expect(said).toBe('Autopilot: Daily limit reachedRaise it or wait a day');
  expect(hint).toContain('Finding good questions: goes on tomorrow, because the daily limit is reached');
  expect((await show('vi', limit))[0]).toEndWith('Hết giới hạn hôm nayTăng lên hoặc chờ mai');
  expect((await show('en', { id: 'connect', kind: 'connect', state: 'attention', why: 'provider_unavailable' }))[0]).toBe('Autopilot: Finding connectionsOpen to see why');
  // What only takes a moment is said as before.
  expect((await show('en', { id: 'read:mill', kind: 'read', name: 'Mill', state: 'waiting', why: 'soon' }))[0]).toBe('Autopilot: Reading Mill: starts in a moment');
});
