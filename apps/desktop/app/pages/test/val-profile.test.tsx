import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { join } from 'node:path';
import { CustomEvent, Event, parseHTML } from 'linkedom';
import { useState } from 'react';
import { I18nProvider } from '../src/ui/i18n';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
const model = crypto.randomUUID();
const clears = new Set<(reason?: 'account') => void>();
/** What the app answers while nobody is signed in and the list was loaded. */
const answers: Record<string, unknown> = {
  'val.catalogue': { ids: [model], round: 7 },
};
Object.assign(window, {
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  tuturuuu: {
    call: async (name: string) => ({ ok: true, value: answers[name] ?? null }),
    onChange: () => () => {},
    onClear(run: (reason?: 'account') => void) {
      clears.add(run);
      return () => void clears.delete(run);
    },
  },
});
const page = {
  window,
  document,
  // The made-up document takes only events of its own kind.
  Event,
  CustomEvent,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  HTMLElement: window.HTMLElement,
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (timer: number) => clearTimeout(timer),
  Element: window.Element,
  Node: window.Node,
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  MutationObserver: class {
    observe() {}
    disconnect() {}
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

/** Set in the process of its own, where the page is drawn. */
const ALONE = 'VAL_PROFILE_ALONE';
const NAME =
  'a model can be chosen while signed out, and another profile takes the draft away';

// The window over the page looks for a document once, while it loads. Another
// file of this run may have loaded it without one, so it gets a new process.
test.skipIf(process.env[ALONE] === '1')(`${NAME}, in a new process`, async () => {
  const run = Bun.spawn([process.execPath, 'test', import.meta.path], {
    cwd: join(import.meta.dir, '..'),
    env: { ...process.env, [ALONE]: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [code, out, news] = await Promise.all([
    run.exited,
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  expect({ code, news: code === 0 ? '' : out + news }).toEqual({
    code: 0,
    news: '',
  });
  expect(news).toContain('1 pass');
}, 30_000);

test.skipIf(process.env[ALONE] !== '1')(NAME, async () => {
  const { createRoot } = await import('react-dom/client');
  // The window over the page looks for a document while it loads.
  const { ValChoices, ValMessage } =
    await import('../src/ui/routes/chat/val');
  /** The model menu and the message window, joined as Chat joins them. */
  function Chat() {
    const [val, setVal] = useState<{ model: string; round: number }>();
    return (
      <>
        <ValChoices choose={(id, round) => setVal({ model: id, round })} />
        {val && <ValMessage {...val} close={() => setVal(undefined)} />}
      </>
    );
  }
  const root = createRoot(document.getElementById('root') as never);
  root.render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <Chat />
      </QueryClientProvider>
    </I18nProvider>
  );
  await settle();
  /** What React has put on this element. The made-up document has no trusted clicks. */
  const propsOf = (element: Element | null) => {
    const key = Object.keys(element ?? {}).find((one) =>
      one.startsWith('__reactProps$')
    );
    if (!element || !key) throw new Error('Not drawn by React');
    return Reflect.get(element, key) as {
      onClick(): void;
      onChange(event: { target: { value: string } }): void;
    };
  };
  const choose = async () => {
    propsOf(document.querySelector(`button[title="${model}"]`)).onClick();
    await settle();
    return document.querySelector('#val-message');
  };
  const field = await choose();
  expect(field).not.toBeNull();
  const send = document.querySelector('#val-send');
  expect(send?.getAttribute('data-model')).toBe(model);
  expect(send?.getAttribute('data-round')).toBe('7');

  propsOf(field).onChange({ target: { value: 'Only for this profile' } });
  await settle();
  expect(document.querySelector('#val-send')?.hasAttribute('disabled')).toBe(
    false
  );

  // The app tells the page that another Val profile is in use now.
  for (const run of [...clears]) run('account');
  await settle();
  expect(document.querySelector('#val-message')).toBeNull();
  expect(document.body.textContent).not.toContain('Only for this profile');

  // It opens again empty, so there is nothing to send.
  expect(await choose()).not.toBeNull();
  expect(document.querySelector('#val-send')?.hasAttribute('disabled')).toBe(
    true
  );
  root.unmount();
  await settle();
});
