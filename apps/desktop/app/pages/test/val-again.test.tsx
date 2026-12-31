import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Event, parseHTML } from 'linkedom';
import { ValKey } from '../src/ui/app/settings/val-key';
import { I18nProvider } from '../src/ui/i18n';

/** Adds a key, gets this answer, and then presses "Try again". */
async function pressAgain(first: object) {
  const { window, document } = parseHTML(
    '<!doctype html><html><body><div id="root"></div></body></html>'
  );
  const calls: unknown[][] = [];
  let saved = false;
  const tuturuuu = {
    async call(name: string, value?: unknown) {
      if (name === 'val.keyState')
        return {
          ok: true,
          value: { on: true, saved, connected: false, round: 1 },
        };
      calls.push([name, value]);
      saved = true;
      return { ok: true, value: calls.length === 1 ? first : { kind: 'done' } };
    },
  };
  const restore: (() => void)[] = [];
  for (const [key, value] of Object.entries({
    window: Object.assign(window, { tuturuuu }),
    document,
    navigator: { language: 'en', onLine: true, userAgent: '' },
    HTMLFormElement: window.HTMLFormElement,
    tuturuuu,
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
      root.render(
        <I18nProvider>
          <QueryClientProvider client={client}>
            <ValKey />
          </QueryClientProvider>
        </I18nProvider>
      );
      for (let press = 0; press < 2; press++) {
        await Bun.sleep(200);
        document
          .querySelector('button')
          ?.dispatchEvent(new Event('click', { bubbles: true }) as never);
      }
      await Bun.sleep(200);
    } finally {
      root.unmount();
      // React schedules passive cleanup after unmount and still needs the window.
      await Bun.sleep(500);
    }
  } finally {
    client.clear();
    for (const undo of restore.reverse()) undo();
  }
  return calls;
}

test('after a key that was not saved, "Try again" asks for the key again', async () => {
  expect(await pressAgain({ kind: 'save-changed' })).toEqual([
    ['val.enroll', { round: 1 }],
    ['val.enroll', { round: 1, replace: true }],
  ]);
});

test('after a saved key without models, "Try again" asks only for the models', async () => {
  expect(await pressAgain({ kind: 'done', connected: false })).toEqual([
    ['val.enroll', { round: 1 }],
    ['val.list', { round: 1 }],
  ]);
});
