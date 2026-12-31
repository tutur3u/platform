import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Event, parseHTML } from 'linkedom';
import { I18nProvider } from '../src/ui/i18n';
import Skills from '../src/ui/app/settings/skills';

test('one toggle refreshes once, keeps the eight switches and shows the saved value', async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  const calls: string[] = [];
  let off: string[] = [];
  const mac = {
    async call(name: string, value: unknown) {
      calls.push(name);
      if (name === 'skills.set') {
        expect(value).toEqual({ ticket: 'a'.repeat(36), skill: 'meeting', enabled: false });
        off = ['meeting'];
      }
      return { ok: true, value: { ticket: (off.length ? 'b' : 'a').repeat(36), off } };
    },
  };
  const restore: (() => void)[] = [];
  for (const [key, value] of Object.entries({
    window, document, navigator: { language: 'en', onLine: true, userAgent: '' },
    HTMLFormElement: window.HTMLFormElement, tuturuuu: mac,
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restore.push(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const client = new QueryClient();
  try {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(document.getElementById('root') as never);
    try {
      root.render(<I18nProvider><QueryClientProvider client={client}><Skills /></QueryClientProvider></I18nProvider>);
      await Bun.sleep(200);
      const switches = () => document.querySelectorAll('[role=switch]');
      expect(switches().length).toBe(8);
      expect(switches()[0]?.getAttribute('aria-checked')).toBe('true');
      switches()[0]?.dispatchEvent(new Event('click', { bubbles: true }) as never);
      await Bun.sleep(200);
      expect(calls).toEqual(['skills.list', 'skills.set', 'skills.list']);
      expect(switches().length).toBe(8);
      expect(switches()[0]?.getAttribute('aria-checked')).toBe('false');
      expect(document.querySelector('[role=status]')?.textContent).toBe('');
    } finally {
      root.unmount();
      // React schedules passive cleanup after unmount and still needs the window.
      await Bun.sleep(500);
    }
  } finally {
    client.clear();
    for (const undo of restore.reverse()) undo();
  }
});
