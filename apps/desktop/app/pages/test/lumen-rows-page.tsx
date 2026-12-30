import { afterAll, beforeAll } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { Activity, type ComponentType } from 'react';
import { I18nProvider } from '../src/ui/i18n';

/** A page of Settings for Lumen's rows, mounted, and the app that answers it. */
export function lumenPage() {
  const { window, document } = parseHTML(
    '<!doctype html><html><head></head><body></body></html>'
  );
  const clears = new Set<() => void>();
  const navigator = { language: 'en', onLine: true, userAgent: '' };
  const app = {
    /** What happened, in its order. */
    steps: [] as string[],
    /** Every question with its values. */
    asked: [] as { name: string; values: object }[],
    answer: (_name: string): unknown => ({ ok: false, why: 'failed' }),
    navigator,
    /** What the app says when it locks, or another person signs in. */
    clear: () => {
      for (const run of clears) run();
    },
  };
  Object.assign(window, {
    tuturuuu: {
      call: async (name: string, values: object) => {
        app.steps.push(name);
        app.asked.push({ name, values });
        return app.answer(name);
      },
      onClear: (run: () => void) => {
        app.steps.push('listens');
        clears.add(run);
        return () => clears.delete(run);
      },
      onSave: () => () => {},
    },
  });
  const before = new Map<string, PropertyDescriptor | undefined>();
  beforeAll(() => {
    const own = { window, document, navigator };
    for (const [name, value] of Object.entries(own)) {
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
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

  async function mount(
    Page: ComponentType,
    first: 'visible' | 'hidden' = 'visible'
  ) {
    const { createRoot } = await import('react-dom/client');
    app.steps.length = 0;
    app.asked.length = 0;
    const box = document.createElement('div');
    document.body.appendChild(box);
    const root = createRoot(box as never);
    const client = new QueryClient();
    client.setQueryData(['settings-mac', 'facts'], {
      hasEngine: true,
      engineRunning: true,
    });
    /** Another build number stands for a page that Settings builds anew. */
    const show = async (mode: 'visible' | 'hidden', build = 0) => {
      root.render(
        <I18nProvider>
          <QueryClientProvider client={client}>
            <Activity mode={mode}>
              <Page key={build} />
            </Activity>
          </QueryClientProvider>
        </I18nProvider>
      );
      await settle();
    };
    await show(first);
    return {
      ...{ show, client },
      html: () => box.innerHTML,
      /** Waits until the page shows this. A busy computer draws later. */
      until: async (text: string) => {
        const end = Date.now() + 5_000;
        while (!box.innerHTML.includes(text) && Date.now() < end)
          await new Promise((resolve) => setTimeout(resolve, 20));
      },
      /** What the memory of the page holds. */
      kept: () =>
        JSON.stringify(
          client
            .getQueryCache()
            .getAll()
            .map((query) => query.state.data ?? null)
        ),
      fire: async (type: string, selector: string) => {
        box
          .querySelector(selector)
          ?.dispatchEvent(new window.Event(type, { bubbles: true }) as never);
        await settle();
      },
      has: (selector: string) => box.querySelector(selector) !== null,
      /** The first button with these words. */
      press: async (words: string) => {
        [...box.querySelectorAll('button')]
          .find((button) => button.textContent === words)
          ?.dispatchEvent(
            new window.Event('click', { bubbles: true }) as never
          );
        await settle();
      },
      end: async () => {
        root.unmount();
        box.remove();
        await settle();
      },
    };
  }
  return { app, mount, settle };
}
