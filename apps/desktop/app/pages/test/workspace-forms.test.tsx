import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { workspaceSource } from '../src/ui/places/workspace-source';

const fixture = workspaceSource('forms', {
  is: 'workspace', word: 'one', name: 'Fixture',
}, async () => ({ ok: false, why: 'failed' }));
const calls: [string, unknown][] = [];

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
  tuturuuu: {
    onClear: heard(clears), onChange: heard(changes),
    async call(name: string, value: unknown) {
      calls.push([name, value]);
      return { ok: false, why: 'failed' };
    },
  },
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

import type { Read } from '../../src/shared/places/contract';

test('lock, sign-out and account changes clear form answers including pending reads', async () => {
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('../src/ui/i18n');
  const { WorkspaceRead } = await import('../src/ui/routes/workspace-reader');
  const root = createRoot(document.getElementById('root') as never);
  const outer = new QueryClient();
  const clients: QueryClient[] = [];
  function Answer({ value }: { value: string }) {
    clients.push(useQueryClient());
    return <p>{value}</p>;
  }
  let refresh = () => {};
  const source = {
    ...fixture,
    onNews: (run: () => void) => {
      refresh = run;
      return () => {};
    },
  };
  let read = (): Promise<Read<string>> => Promise.resolve({ is: 'here', value: 'Fixture A' });
  root.render(
    <QueryClientProvider client={outer}>
      <I18nProvider>
        <WorkspaceRead source={source} request={['responses']} read={() => read()}>
          {(value) => <Answer value={value} />}
        </WorkspaceRead>
      </I18nProvider>
    </QueryClientProvider>
  );
  try {
    await settle();
    for (const reason of [undefined, 'account', 'account'] as const) {
      expect(document.body.textContent).toBe('Fixture A');
      const client = clients.at(-1)!;
      let finish = (_: Read<string>) => {};
      read = () => new Promise<Read<string>>((resolve) => { finish = resolve; });
      refresh();
      await settle();
      for (const clear of [...clears]) (clear as (why?: 'account') => void)(reason);
      await settle();
      expect(document.body.textContent).toBe('');
      expect(client.getQueryCache().getAll()).toEqual([]);
      finish({ is: 'here', value: 'Late fixture' });
      await settle();
      expect(document.body.textContent).toBe('');
      expect(client.getQueryCache().getAll()).toEqual([]);
      read = () => Promise.resolve({ is: 'here', value: 'Fixture A' });
      tell(changes);
      await settle();
      expect(clients.at(-1)).not.toBe(client);
    }
    expect(outer.getQueryCache().getAll()).toEqual([]);
  } finally {
    root.unmount();
    await settle();
  }
}, 15000);

test('retry asks for a new sign-in after either website refusal', async () => {
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('../src/ui/i18n');
  const { WorkspaceRead } = await import('../src/ui/routes/workspace-reader');
  const root = createRoot(document.getElementById('root') as never);
  try {
    for (const why of ['stopped', 'sign-in', 'offline'] as const) {
      let retries = 0;
      let reads = 0;
      const source = {
        ...fixture,
        onNews: () => () => {},
        async tryAgain() { retries++; },
      };
      root.render(
        <I18nProvider>
          <WorkspaceRead<string> key={why} source={source} request={['forms']}
            read={async () => {
              reads++;
              return { is: 'closed', why };
            }}>
            {(value) => <p>{value}</p>}
          </WorkspaceRead>
        </I18nProvider>
      );
      await settle();
      expect(reads).toBe(1);
      expect(retries).toBe(0);
      document.querySelector('button')!.click();
      await settle();
      expect(retries).toBe(why === 'offline' ? 0 : 1);
      expect(reads).toBe(why === 'offline' ? 2 : 1);
    }
  } finally {
    root.unmount();
    await settle();
  }
}, 10000);

test('the current workspace’s Forms website opens only on a click, even if reading fails', async () => {
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('../src/ui/i18n');
  const { WorkspaceForms } = await import('../src/ui/routes/forms/workspace');
  const root = createRoot(document.getElementById('root') as never);
  const source = { ...fixture, onNews: () => () => {} };
  try {
    root.render(<I18nProvider><WorkspaceForms source={source} /></I18nProvider>);
    await settle();
    expect(document.body.textContent).toContain('Fixture');
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(calls).toEqual([]);
    const open = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent === 'Open on the website'
    );
    expect(open).toBeDefined();
    open!.click();
    await settle();
    expect(calls).toEqual([['at.forms.website', {}]]);
    expect(document.body.textContent).toContain('Could not open the website.');
  } finally {
    root.unmount();
    await settle();
  }
});
