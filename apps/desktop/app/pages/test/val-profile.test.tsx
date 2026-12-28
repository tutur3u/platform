import { afterAll, beforeAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CustomEvent, Event, parseHTML } from 'linkedom';
import { I18nProvider } from '../src/ui/i18n';

/** Set in the process of its own, where the page is drawn. */
const ALONE = 'VAL_PROFILE_ALONE';
const NAME =
  'a model can be chosen in Chat while signed out, and another profile takes the draft away';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
const model = crypto.randomUUID();
const clears = new Set<(reason?: 'account') => void>();
/** What the app answers while nobody is signed in and the list of Val was loaded. */
const answers: Record<string, unknown> = {
  'val.catalogue': { ids: [model], round: 7 },
  'chat.models': {
    value: { models: [], more: [], usual: null, search: { place: 'device' } },
  },
};
const box = { x: 0, y: 0, top: 0, left: 0, right: 9, bottom: 9 };
const style = () => ({ getPropertyValue: () => '' });
Object.assign(window, {
  getComputedStyle: style,
  tuturuuu: {
    call: async (name: string) =>
      name in answers
        ? { ok: true, value: answers[name] }
        : { ok: false, why: 'failed' },
    onChange: () => () => {},
    onSave: () => () => {},
    onClear(run: (reason?: 'account') => void) {
      clears.add(run);
      return () => void clears.delete(run);
    },
  },
});
Object.assign(window.HTMLElement.prototype, {
  focus() {},
  scrollIntoView() {},
  getBoundingClientRect: () => ({ ...box, width: 9, height: 9 }),
  getClientRects: () => [],
});
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const page = {
  window,
  document,
  // The made-up document takes only events of its own kind.
  Event,
  CustomEvent,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  addEventListener() {},
  removeEventListener() {},
  getComputedStyle: style,
  HTMLElement: window.HTMLElement,
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (timer: number) => clearTimeout(timer),
  Element: window.Element,
  Node: window.Node,
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
};
const before = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  if (process.env[ALONE] !== '1') return;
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

// The window over the page looks for a document once, while it loads. Another
// file of this run may have loaded it without one, so it gets a new process.
test.skipIf(process.env[ALONE] === '1')(
  `${NAME}, in a new process`,
  async () => {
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
    expect(code === 0 ? '' : out + news).toBe('');
    expect(news).toContain('1 pass');
  },
  30_000
);

test.skipIf(process.env[ALONE] !== '1')(
  NAME,
  async () => {
    const { createRoot } = await import('react-dom/client');
    const { Talk } = await import('../src/ui/routes/chat/talk');
    const root = createRoot(document.getElementById('root') as never);
    root.render(
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <Talk picked={null} onPick={() => {}} onOpen={() => {}} />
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
        onClick(event: object): void;
        onChange(event: { target: { value: string } }): void;
      };
    };
    const find = (query: string) =>
      document.querySelector(query) as unknown as Element | null;
    const press = async (query: string) => {
      propsOf(find(query)).onClick({ defaultPrevented: false });
      await settle();
    };
    /** As a person does it: the model menu of Chat, then the model. */
    const choose = async () => {
      await press('button.chat-model');
      await press(`button[title="${model}"]`);
      return find('#val-message');
    };
    const field = await choose();
    expect(field).not.toBeNull();
    const send = () => find('#val-send');
    expect(send()?.getAttribute('data-model')).toBe(model);
    expect(send()?.getAttribute('data-round')).toBe('7');

    propsOf(field).onChange({ target: { value: 'Only for this profile' } });
    await settle();
    expect(send()?.hasAttribute('disabled')).toBe(false);

    // The app tells the page that another Val profile is in use now.
    for (const run of [...clears]) run('account');
    await settle();
    expect(find('#val-message')).toBeNull();
    expect(document.body.textContent).not.toContain('Only for this profile');

    // It opens again empty, so there is nothing to send.
    expect(await choose()).not.toBeNull();
    expect(send()?.hasAttribute('disabled')).toBe(true);
    root.unmount();
    await settle();
  },
  20_000
);
