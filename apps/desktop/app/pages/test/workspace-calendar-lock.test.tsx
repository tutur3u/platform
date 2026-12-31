import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { textFor } from '../../src/page/text';
import type { Source } from '../../src/shared/places/contract';
import { checkLock } from './workspace-lock';

checkLock('event', async () =>
  (await import('../src/ui/routes/calendar/workspace')).WorkspaceCalendar);

test('news refreshes the planner quietly and keeps the same event open', async () => {
  const { window, document } = parseHTML('<html><body><main></main></body></html>');
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window, document })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const client = new QueryClient();
  const wait = () => new Promise(resolve => setTimeout(resolve, 180));
  let unmount = () => {};
  try {
    const { createRoot } = await import('react-dom/client');
    const { useOpenEvent } = await import('../src/ui/routes/calendar/workspace');
    const reads: string[] = [];
    const background: boolean[] = [];
    let news = () => {};
    const source: Source = {
      place: { is: 'workspace', word: 'one', name: 'Team' },
      state: async () => ({ is: 'read-only', why: 'not-yet' }),
      list: async () => ({ is: 'here', value: { rows: [], next: null } }),
      read: async (_kind, id) => {
        reads.push(id);
        if (reads.length === 3) return { is: 'closed', why: 'offline' };
        if (reads.length === 4) return { is: 'closed', why: 'no-access' };
        return { is: 'here', value: {
          id, kind: 'event', seen: 'one', locked: {}, cannot: {}, inTrash: false,
          fields: { title: 'Meeting ' + reads.length, location: '', start: 100, end: 200 },
        } };
      },
      save: async () => { throw new Error('Unexpected save'); },
      onNews(run) { news = run; return () => { news = () => {}; }; },
      tryAgain: async () => {},
    };
    const calendar = { current: {
      async refresh(quiet = false) { background.push(quiet); },
    } };
    function Detail() {
      const { opened, open, event } = useOpenEvent(source, textFor('en'), calendar);
      return <button onClick={() => open('first')}>{opened && event?.title}</button>;
    }
    const root = createRoot(document.querySelector('main') as never);
    unmount = () => root.unmount();
    root.render(<QueryClientProvider client={client}><Detail /></QueryClientProvider>);
    await wait();
    document.querySelector('button')!.click();
    await wait();
    expect(document.body.textContent).toBe('Meeting 1');
    news();
    await wait();
    expect(document.body.textContent).toBe('Meeting 2');
    expect(reads).toEqual(['first', 'first']);
    expect(background).toEqual([true]);
    news();
    await wait();
    expect(document.body.textContent).toBe('Meeting 2');
    news();
    await wait();
    expect(document.body.textContent).toBe('');
    expect(reads).toHaveLength(4);
  } finally {
    unmount();
    await wait();
    client.clear();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
