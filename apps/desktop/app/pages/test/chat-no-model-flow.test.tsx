import { afterAll, beforeAll, expect, test } from 'bun:test';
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

/** Set in the process of its own, where the page is drawn. */
const ALONE = 'CHAT_NO_MODEL_ALONE';
const NAME =
  'a first question without a model stays, leads to one, and is sent once it is there';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
const asked: { question?: string }[] = [];
const ollama = { provider: 'ollama', label: 'Ollama' };
const model = { ...ollama, model: 'made-up:4b', place: 'device' };
/** What Ollama has now. */
const has: object[] = [];
/** What the app still knows of this Mac from before. */
const known: object[] = [];
/** What new chats begin with. */
let usual: object | null = null;
/** How often the page asked for the list. */
let looks = 0;
const answers: Record<string, (values: object) => unknown> = {
  'chat.models': () => {
    looks += 1;
    return {
      models: [...has],
      more: has.length ? [] : [{ ...ollama, need: 'setup' }],
      usual: null,
      search: { place: 'device' },
    };
  },
  'chat.modelsHere': () => [...known],
  'chat.preferred': () => usual,
  'chat.unsent': () => ({
    text: '',
    whose: 'nobody',
    aside: false,
    isSaved: true,
    accounts: 0,
    since: 0,
  }),
  'chat.keepUnsent': () => true,
  'chat.ask': (values) => {
    asked.push(values);
    const base = { chat: crypto.randomUUID(), seen: 'x' };
    return has.length
      ? { ...base, run: crypto.randomUUID() }
      : { ...base, code: 'no_model' };
  },
};
const box = { x: 0, y: 0, top: 0, left: 0, right: 9, bottom: 9 };
const style = () => ({ getPropertyValue: () => '' });
Object.assign(window, {
  getComputedStyle: style,
  tuturuuu: {
    call: async (name: string, values: object) => {
      const answer = answers[name];
      return answer
        ? { ok: true, value: { value: answer(values) } }
        : { ok: false, why: 'failed' };
    },
    onChange: () => () => {},
    onSave: () => () => {},
    onClear: () => () => {},
  },
});
Object.assign(window.HTMLElement.prototype, {
  focus() {},
  scrollIntoView() {},
  getBoundingClientRect: () => ({ ...box, width: 9, height: 9 }),
  getClientRects: () => [],
});
Object.defineProperty(document, 'activeElement', { value: document.body });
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
    const opened: string[] = [];
    const place = document.getElementById('root') as never;
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory(),
    });
    const drawn = async () => {
      const root = createRoot(place);
      root.render(
        <I18nProvider>
          <QueryClientProvider client={new QueryClient()}>
            <RouterContextProvider router={router}>
              <Talk
                picked={null}
                onPick={() => {}}
                onOpen={(chat) => void opened.push(chat)}
              />
            </RouterContextProvider>
          </QueryClientProvider>
        </I18nProvider>
      );
      await settle();
      return async () => {
        root.unmount();
        await settle();
      };
    };
    /** What React has put on this element. The made-up document has no trusted clicks. */
    const propsOf = (element: Element | null | undefined) => {
      const key = Object.keys(element ?? {}).find((one) =>
        one.startsWith('__reactProps$')
      );
      if (!element || !key) throw new Error('Not drawn by React');
      return Reflect.get(element, key) as {
        onClick(event: object): void;
        onSubmit(event: object): void;
        onChange(event: { target: { value: string } }): void;
      };
    };
    const all = (query: string) =>
      [...document.querySelectorAll(query)] as unknown as Element[];
    const note = () => all('#chat-note')[0]?.textContent ?? '';
    const button = (text: string) =>
      all('button').find((one) => one.textContent === text);
    const press = async (text: string) => {
      propsOf(button(text)).onClick({ defaultPrevented: false });
      await settle();
    };
    /** Closes the list of models, or opens it, which reads it again. */
    const menu = async () => {
      propsOf(all('button.chat-model')[0]).onClick({ defaultPrevented: false });
      await settle();
    };
    const send = async () => {
      propsOf(all('form.chat-field')[0]).onSubmit({ preventDefault() {} });
      await settle();
    };
    const field = () => all('form.chat-field textarea')[0];
    const write = async (value: string) => {
      propsOf(field()).onChange({ target: { value } });
      await settle();
    };
    const needs = 'Chat needs an AI model on this Mac';

    let close = await drawn();
    await write('A made-up question?');
    await send();
    expect(asked).toHaveLength(1);
    expect(opened).toEqual([]);
    expect(note()).toContain(needs);
    expect(Reflect.get(propsOf(field()), 'value')).toBe('A made-up question?');

    await press('Show how');
    expect(document.body.textContent).toContain('Mira needs a model to answer.');
    expect(button('Download a model')).toBeDefined();
    expect(note()).toBe('');
    await menu();
    expect(note()).toContain(needs);

    has.push(model);
    await menu();
    expect(button('Show how')).toBeUndefined();
    await menu();
    expect(note()).toBe('');
    expect(Reflect.get(propsOf(field()), 'value')).toBe('A made-up question?');
    await send();
    expect(asked.map(({ question }) => question)).toEqual([
      'A made-up question?',
      'A made-up question?',
    ]);
    expect(opened).toHaveLength(1);
    await close();

    // It is sent without looking again: the empty list of before says nothing any more.
    has.length = 0;
    close = await drawn();
    await write('Another one?');
    await send();
    await press('Show how');
    await menu();
    expect(note()).toContain(needs);
    has.push(model);
    const before = looks;
    await send();
    expect(opened).toHaveLength(2);
    expect(note()).toBe('');
    // Only a press on the menu may ask for the list.
    expect(looks).toBe(before);
    await close();

    // Another model was used before, and it is gone.
    has.length = 0;
    usual = { provider: 'ollama', model: 'older:1b' };
    close = await drawn();
    await write('A third one?');
    await send();
    expect(note()).toContain(needs);
    has.push(model);
    await press('Show how');
    await menu();
    expect(note()).not.toContain(needs);
    expect(note()).toContain('older:1b');
    await close();

    // The list still names a model, but Ollama has quit since.
    has.splice(0, has.length, model);
    known.push(model);
    usual = null;
    close = await drawn();
    await write('A fourth one?');
    has.length = 0;
    await send();
    expect(note()).toContain(needs);
    expect(button('Show how')).toBeDefined();
    expect(Reflect.get(propsOf(field()), 'value')).toBe('A fourth one?');
    await close();
  },
  25_000
);
