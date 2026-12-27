import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { OwnStore } from '../src/ui/routes/chat/own-store';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
const clears = new Set<() => void>();
const changes = new Set<() => void>();
const heard = (all: Set<() => void>) => (run: () => void) => {
  all.add(run);
  return () => void all.delete(run);
};
const tell = (all: Set<() => void>) => {
  for (const run of [...all]) run();
};
const page = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  tuturuuu: { onClear: heard(clears), onChange: heard(changes) },
};
const before = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  for (const [name, value] of Object.entries(page)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  }
});
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

test('nobody finds what a page read for somebody else', async () => {
  const { createRoot } = await import('react-dom/client');
  /** What the next read does. */
  let read = (): Promise<string> => Promise.resolve('Bread of A');
  function Part() {
    const { data, error } = useQuery({
      queryKey: ['graph'],
      queryFn: () => read(),
    });
    return <p>{data ?? (error ? 'failed' : 'empty')}</p>;
  }
  // The store around it stays, as it does in the app.
  const outer = new QueryClient();
  const root = createRoot(document.getElementById('root') as never);
  const show = (isOpen: boolean) =>
    root.render(
      <QueryClientProvider client={outer}>
        {isOpen ? (
          <OwnStore>
            <Part />
          </OwnStore>
        ) : (
          <p>Records</p>
        )}
      </QueryClientProvider>
    );
  const shown = () => document.body.textContent;

  show(true);
  await settle();
  expect(shown()).toBe('Bread of A');

  // A leaves the page, B signs in, and comes back while the read is slow.
  show(false);
  await settle();
  tell(clears);
  tell(changes);
  let fail = (_: Error) => {};
  read = () =>
    new Promise((_, reject) => {
      fail = reject;
    });
  show(true);
  await settle();
  expect(shown()).toBe('empty');
  // Then the read fails, and still nothing of A is there.
  fail(new Error('offline'));
  await settle();
  expect(shown()).toBe('failed');

  // With the page open, it is empty from the change until the app knows who it is.
  read = () => Promise.resolve('Bread of B');
  tell(clears);
  await settle();
  expect(shown()).toBe('');
  tell(changes);
  await settle();
  expect(shown()).toBe('Bread of B');
  expect(outer.getQueryCache().getAll()).toEqual([]);

  root.unmount();
  await settle();
  expect(clears.size + changes.size).toBe(0);
});
