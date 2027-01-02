import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Event, parseHTML } from 'linkedom';
import { ValKey } from '../src/ui/app/settings/val-key';
import { I18nProvider } from '../src/ui/i18n';

/** Adds a key, gets this answer, and then presses the first button again. */
async function pressAgain(first: object, saves = true) {
  const { window, document } = parseHTML(
    '<!doctype html><html><body><div id="root"></div></body></html>'
  );
  const calls: unknown[][] = [];
  let said = '';
  let saved = false;
  const tuturuuu = {
    async call(name: string, value?: unknown) {
      if (name === 'val.keyState')
        return {
          ok: true,
          value: {
            ...{ on: true, saved, connected: false, round: 1 },
            ...{
              active: saved ? 'default' : null,
              keys: saved ? [{ id: 'default', label: 'Key 1', state: 'saved' }] : [],
            },
          },
        };
      calls.push([name, value]);
      saved = saves;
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
        said = document.querySelector('[role=status]')?.textContent ?? '';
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
  return { calls, said };
}

test('after a key that was not saved, the same button asks for it again', async () => {
  const { calls } = await pressAgain({ kind: 'save-changed' }, false);
  expect(calls).toEqual([
    ['val.enroll', { round: 1, label: 'Key 1' }],
    ['val.enroll', { round: 1, label: 'Key 1' }],
  ]);
});

test('after a saved key that could not be checked, "Try again" asks about it only', async () => {
  const first = { kind: 'done', answer: 'no_connection', connected: false };
  const { calls, said } = await pressAgain(first);
  expect(said).toStartWith('Key 1 is saved. There is no connection');
  expect(calls).toEqual([
    ['val.enroll', { round: 1, label: 'Key 1' }],
    ['val.list', { round: 1, id: 'default' }],
  ]);
});
