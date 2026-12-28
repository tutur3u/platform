import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Event, parseHTML } from 'linkedom';
import { Suspense } from 'react';
import type { OwnAnswer } from '../../src/shared/own-calls';
import Labs from '../src/ui/app/settings/labs';
import { PageBoundary } from '../src/ui/app/settings/page-boundary';
import { en } from '../src/ui/app/texts/labs';
import { I18nProvider } from '../src/ui/i18n';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
/** What this Mac answers, one after the other. */
const answers: OwnAnswer[] = [];
let asked = 0;
const call = (name: string): Promise<OwnAnswer> => {
  // The Val row of Labs asks for itself. It is not the page's own question.
  if (name === 'val.switch')
    return Promise.resolve({ ok: false, why: 'failed' });
  asked += 1;
  return Promise.resolve(answers.shift() ?? { ok: false, why: 'failed' });
};
const before = new Map<string, PropertyDescriptor | undefined>();
const page = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  // A switch looks for the form around it.
  HTMLFormElement: window.HTMLFormElement,
  // The made-up window looks here for what it doesn't have.
  tuturuuu: { call },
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

test('a page of Settings that failed asks again, and is there then', async () => {
  // It looks for the page as soon as it is loaded.
  const { createRoot } = await import('react-dom/client');
  answers.push(
    { ok: false, why: 'failed' },
    { ok: false, why: 'failed' },
    { ok: true, value: { tabs: true } }
  );
  const faults: string[] = [];
  const root = createRoot(document.getElementById('root') as never, {
    onCaughtError: (fault) => faults.push(String(fault)),
  });
  root.render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <Suspense fallback={null}>
          <PageBoundary>
            <Labs labs={['tabs']} />
          </PageBoundary>
        </Suspense>
      </QueryClientProvider>
    </I18nProvider>
  );
  await settle();
  const again = () =>
    document
      .querySelector('[role=status] button')
      ?.dispatchEvent(new Event('click', { bubbles: true }) as never);
  expect(asked).toBe(1);
  expect(document.querySelectorAll('[role=status] button').length).toBe(1);
  // The second answer fails too, and the way back stays.
  again();
  await settle();
  expect(asked).toBe(2);
  expect(document.querySelectorAll('[role=status] button').length).toBe(1);
  again();
  await settle();
  expect(asked).toBe(3);
  // Only the two answers have failed, and not the page itself.
  expect(faults).toEqual(['Error: failed', 'Error: failed']);
  expect(document.querySelectorAll('[role=status] button').length).toBe(0);
  expect(document.body.textContent).toContain(en['labs.hint']);
  root.unmount();
  // React finishes after that, and still looks for the window then.
  await settle();
});
