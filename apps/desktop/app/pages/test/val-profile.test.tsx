import { afterAll, beforeAll, expect, mock, test } from 'bun:test';
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router';
import { CustomEvent, Event, parseHTML } from 'linkedom';
import { I18nProvider } from '../src/ui/i18n';
import type { Chosen } from '../src/ui/routes/chat/types';

/** Set in the process of its own, where the page is drawn. */
const ALONE = 'VAL_PROFILE_ALONE';
const NAME =
  'a question goes from the message box to RMIT Val, and another profile takes the draft away';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
const model = crypto.randomUUID();
const CHAT = '33333333-3333-4333-8333-333333333333';
const LATER = '44444444-4444-4444-8444-444444444444';
/** Everything that was asked of the app. */
const calls: { name: string; values?: unknown }[] = [];
const clears = new Set<(reason?: 'account') => void>();
/** What the app answers while nobody is signed in and the list of Val was loaded. */
const answers: Record<string, unknown> = {
  'val.catalogue': { ids: [model], round: 7 },
  'chat.unsent': { value: { whose: 'person', accounts: 1, since: 1, text: '' } },
  'chat.keepUnsent': { value: true },
  'chat.preferred': { value: null },
  'chat.modelsHere': { value: [] },
  'chat.running': { value: [] },
  'chat.chats': { value: [] },
  'chat.skills': { value: [] },
  'chat.ask': { value: { chat: CHAT, seen: 'a'.repeat(64), run: CHAT } },
  'chat.models': {
    value: { models: [], more: [], usual: null, search: { place: 'device' } },
  },
};
const box = { x: 0, y: 0, top: 0, left: 0, right: 9, bottom: 9 };
const style = () => ({ getPropertyValue: () => '' });
Object.assign(window, {
  getComputedStyle: style,
  tuturuuu: {
    call: async (name: string, values?: unknown) => {
      calls.push({ name, values });
      return name in answers
        ? { ok: true, value: answers[name] }
        : { ok: false, why: 'failed' };
    },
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
    // Only Tuturuuu (Dev) offers Val in Chat, whichever build this runs in.
    const entries = await import('../../src/shared/news/entries');
    mock.module('../../src/shared/news/entries', () => ({
      ...entries,
      CHANNEL: 'dev',
    }));
    const { createRoot } = await import('react-dom/client');
    const { useSyncExternalStore } = await import('react');
    const { Talk } = await import('../src/ui/routes/chat/talk');
    const { drafts } = await import('../src/ui/routes/chat/drafts');
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/chat'] }),
    });
    const opened: string[] = [];
    // One for each person, as the page of Chat does it.
    function Chat({ chat, picked }: { chat?: string; picked: Chosen }) {
      const { subscribe, person } = drafts;
      return (
        <Talk
          key={useSyncExternalStore(subscribe, person, person)}
          chat={chat}
          picked={picked}
          onPick={() => {}}
          onOpen={(chat) => opened.push(chat)}
        />
      );
    }
    const val: Chosen = { provider: 'rmit-val', model, place: 'cloud' };
    const draw = async (picked: Chosen, chat?: string) => {
      const root = createRoot(document.getElementById('root') as never);
      root.render(
        <I18nProvider>
          <QueryClientProvider client={new QueryClient()}>
            <RouterContextProvider router={router as never}>
              <Chat chat={chat} picked={picked} />
            </RouterContextProvider>
          </QueryClientProvider>
        </I18nProvider>
      );
      await settle();
      return root;
    };
    const root = await draw(val);
    /** What React has put on this element. The made-up document has no trusted clicks. */
    const propsOf = (query: string) => {
      const element = document.querySelector(query) as unknown as Element | null;
      const key = Object.keys(element ?? {}).find((one) =>
        one.startsWith('__reactProps$')
      );
      if (!element || !key) throw new Error(`${query} is not drawn`);
      return Reflect.get(element, key) as {
        value: string;
        onSubmit(event: object): void;
        onChange(event: { target: { value: string } }): void;
      };
    };
    const field = () => propsOf('form textarea');
    const write = async (value: string) => {
      field().onChange({ target: { value } });
      await settle();
    };
    const asked = () => calls.filter(({ name }) => name === 'chat.ask');
    expect(document.querySelector('button.chat-model')?.textContent).toContain(
      model
    );

    // Where it goes stands beside Send, before anything is typed.
    expect(document.body.textContent).toContain('Goes to val.rmit.edu.au');

    // The app tells the page that another profile is in use now.
    await write('Only for this profile');
    expect(field().value).toBe('Only for this profile');
    for (const run of [...clears]) run('account');
    await settle();
    expect(field().value).toBe('');
    expect(document.body.textContent).not.toContain('Only for this profile');

    // Nothing was asked by itself. Send asks once, and it names Val.
    await write('When does the harbour open?');
    expect(asked()).toEqual([]);
    propsOf('form').onSubmit({ preventDefault() {} });
    await settle();
    expect(asked()).toEqual([
      {
        name: 'chat.ask',
        values: {
          question: 'When does the harbour open?',
          locale: 'en',
          picked: { provider: 'rmit-val', model, place: 'cloud' },
          first: true,
        },
      },
    ]);
    expect(opened).toEqual([CHAT]);
    root.unmount();
    await settle();

    // In another chat, the page was loaded again after Val refused. The question is still there and can be asked again.
    const turn = { sources: [], createdAt: 5 };
    const small = { provider: 'ollama', model: 'small' };
    Object.assign(answers, {
      'chat.modelsHere': {
        value: [{ ...small, name: 'Small', label: 'Ollama', place: 'device' }],
      },
      'chat.chat': {
        value: {
          thread: { id: LATER, title: 'Harbour', ...val, updatedAt: 6 },
          seen: 'a'.repeat(64),
          turns: [
            { ...turn, ...small, id: 'a', question: 'One?', answer: 'Yes.' },
            { ...turn, ...val, id: 'b', question: 'Two?', answer: 'No.' },
          ],
        },
      },
      'chat.running': {
        value: [
          { chat: LATER, run: LATER, state: 'failed', question: 'And Sunday?' },
        ],
      },
      'chat.join': { value: { run: LATER } },
      'chat.next': {
        value: { change: 1, state: 'failed', text: '', code: 'val_limited' },
      },
    });
    const text = () => document.body.textContent ?? '';
    const saved = await draw(val, LATER);
    expect(text()).toContain('And Sunday?');
    expect(text()).toContain('RMIT Val is limiting requests');
    expect(text()).toContain('Ask again');
    // Both answers say who gave them.
    expect(text()).toContain(`${model} · RMIT Val`);
    expect(text()).toContain('Small');
    expect(text()).not.toContain('also gets the earlier Val messages');
    saved.unmount();
    await settle();

    // Another model reads the whole chat, and the page says so.
    const other = await draw({ ...small, place: 'device' }, LATER);
    expect(text()).toContain('Small also gets the earlier Val messages');
    expect(text()).not.toContain('Goes to val.rmit.edu.au');
    other.unmount();
    await settle();
  },
  20_000
);
