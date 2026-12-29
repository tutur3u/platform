import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { Activity } from 'react';
import Models from '../src/ui/app/settings/models';
import { I18nProvider } from '../src/ui/i18n';

const asked: string[] = [];
const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
Object.assign(window, {
  tuturuuu: {
    onClear: () => () => {},
    call: async (name: string) => {
      asked.push(name);
      if (name === 'settings.facts')
        return { ok: true, value: { hasEngine: true, engineRunning: true } };
      if (name === 'settings.startEngine')
        return {
          ok: true,
          value: asked.filter((item) => item === name).length === 2,
        };
      if (name === 'val.keyState')
        return { ok: true, value: { on: false, saved: true, round: 1 } };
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
            <Models />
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
  expect(
    document.querySelector('[data-local-section=models] button')
  ).not.toBeNull();
  await news();
  expect(asked).toEqual([]);

  await show('visible');
  expect(asked).toEqual(['settings.facts']);
  const button = () =>
    document.querySelector<HTMLButtonElement>(
      '[data-local-section=models] button'
    )!;
  button().click();
  await settle();
  expect(button().textContent).toBe('Try again');
  expect(asked).toEqual(['settings.facts', 'settings.startEngine']);
  button().click();
  await settle();
  expect(asked.splice(0, 3)).toEqual([
    'settings.facts',
    'settings.startEngine',
    'settings.startEngine',
  ]);
  expect(document.body.textContent).toContain('Delete key');
  expect([...asked].sort()).toEqual(['models.state', 'val.keyState']);

  await show('hidden');
  await news();
  expect([...asked].sort()).toEqual(['models.state', 'val.keyState']);
  root.unmount();
  await settle();
});
