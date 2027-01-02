import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { Activity } from 'react';
import ApiKeys from '../src/ui/app/settings/api-keys';
import { ModelControls } from '../src/ui/app/settings/models';
import { I18nProvider } from '../src/ui/i18n';

const asked: string[] = [];
const VAL = {
  ...{ on: false, saved: true, round: 1, active: 'default' },
  keys: [{ id: 'default', label: '', state: 'saved' }],
};
let disabled = false;
let starts = 0;
const firstStart = Promise.withResolvers<boolean>();
/** What the check of the models answers. Without it, everything fails. */
let check: unknown;
const PENDING = {
  ...{ discoveryPending: true, models: [], more: [], chat: null },
  jobs: { ask: null, suggest: null, connect: null },
  ...{ isOff: false, background: false, isPaused: false, keys: 'keychain' },
  providers: [],
};
const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
Object.assign(window, {
  tuturuuu: {
    onClear: () => () => {},
    call: async (name: string) => {
      asked.push(name);
      if (name === 'settings.facts')
        return { ok: true, value: { hasEngine: true, engineRunning: false, engineDisabled: disabled } };
      if (name === 'settings.startEngine')
        return {
          ok: true,
          value: ++starts === 1 ? await firstStart.promise : starts === 2,
        };
      if (name === 'val.keyState')
        return { ok: true, value: VAL };
      if (check && name === 'models.local')
        return { ok: true, value: { value: PENDING } };
      if (check && name === 'models.state') return { ok: true, value: check };
      return { ok: true, value: { code: 'failed' } };
    },
  },
});
const before = new Map<string, PropertyDescriptor | undefined>();
const page = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
};
beforeAll(() => {
  for (const [name, value] of Object.entries(page)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});
// React may keep back for 300 ms what comes after a wait.
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

test('built ahead behind another page, it asks this Mac for nothing', async () => {
  const { createRoot } = await import('react-dom/client');
  const client = new QueryClient();
  const root = createRoot(document.getElementById('root') as never);
  const show = async (mode: 'visible' | 'hidden') => {
    root.render(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <Activity mode={mode}>
            <ApiKeys />
          </Activity>
        </QueryClientProvider>
      </I18nProvider>
    );
    await settle();
  };
  /** What the app does with every piece of news from this Mac. */
  const news = async () => {
    await client.invalidateQueries({ queryKey: ['settings-mac'] });
    await settle();
  };

  await show('hidden');
  // It is built, so the silence below is not that of a missing page.
  const pending = () =>
    document.querySelector('[data-local-section=api-keys] [data-slot=skeleton]');
  expect(pending()).not.toBeNull();
  const status = document.querySelector('[data-local-section=api-keys] [role=status]');
  expect(status?.classList.contains('sr-only')).toBe(true);
  expect(status?.textContent).toBe('Loading…');
  await news();
  expect(asked).toEqual([]);

  await show('visible');
  // The list of keys doesn't wait for the engine.
  const first = [
    ...['settings.facts', 'settings.startEngine'],
    ...['models.local', 'val.keyState'],
  ];
  expect([...asked].sort()).toEqual([...first].sort());
  expect(document.querySelector('[data-key-row]')).not.toBeNull();
  firstStart.resolve(false);
  await settle();
  expect(pending()).toBeNull();
  const button = () =>
    document.querySelector<HTMLButtonElement>(
      '[data-local-section=api-keys] button'
    )!;
  expect(button().textContent).toBe('Try again');
  asked.length = 0;
  button().click();
  await settle();
  // Only what failed is asked again.
  expect(asked).toEqual(['settings.startEngine', 'models.local']);
  expect(pending()).toBeNull();
  expect(document.body.textContent).toContain('Key saved');

  const control = document.querySelector('button');
  expect(control).toBeTruthy();
  for (const hidden of [true, false]) {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new window.Event('visibilitychange'));
    await settle();
    expect(document.querySelector('button')).toBe(control);
  }
  expect(asked.filter((name) => name === 'settings.startEngine')).toHaveLength(2);
  expect(document.body.textContent).toContain('Try again');
  asked.length = 0;
  await show('hidden');
  await news();
  expect(asked).toEqual([]);
  root.unmount();
  await settle();
});

test('an intentional disable stays off, including after Check again', async () => {
  const { createRoot } = await import('react-dom/client');
  const client = new QueryClient();
  const root = createRoot(document.getElementById('root') as never);
  disabled = true;
  asked.length = 0;
  try {
    root.render(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <ApiKeys />
        </QueryClientProvider>
      </I18nProvider>
    );
    await settle();
    expect(asked).toEqual(['settings.facts']);
    const button = document.querySelector<HTMLButtonElement>(
      '[data-local-section=api-keys] button'
    );
    expect(button?.textContent).toBe('Check again');
    button?.click();
    await settle();
    expect(asked).toEqual(['settings.facts', 'settings.facts']);
  } finally {
    root.unmount();
    // React schedules a passive-effects callback that reads window.event.
    // Keep the synthetic window until that callback has drained.
    await settle();
    disabled = false;
    client.clear();
  }
});

test('a check of the models that did not get through can always be tried again', async () => {
  const { createRoot } = await import('react-dom/client');
  const client = new QueryClient();
  const root = createRoot(document.getElementById('root') as never);
  const again = () =>
    document.querySelector<HTMLButtonElement>('[data-check-models]');
  const checks = () => asked.filter((name) => name === 'models.state').length;
  asked.length = 0;
  // This one has no words of its own.
  check = { code: 'cancelled' };
  try {
    root.render(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <ModelControls />
        </QueryClientProvider>
      </I18nProvider>
    );
    await settle();
    expect(checks()).toBe(1);
    expect(again()?.textContent).toBe('Try again');
    expect(document.body.textContent).not.toContain('Checking');
    // An answer that leaves it open does not start one check after another.
    check = { value: PENDING };
    again()?.click();
    await settle();
    expect(checks()).toBe(2);
    expect(again()?.textContent).toBe('Try again');
    check = { value: { ...PENDING, discoveryPending: false, isOff: true } };
    again()?.click();
    await settle();
    expect(checks()).toBe(3);
    expect(again()).toBeNull();
  } finally {
    root.unmount();
    await settle();
    check = undefined;
    client.clear();
  }
});
