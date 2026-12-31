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
// Loaded before there is a made-up document: some of its parts look for a real one while they load.
import '../src/ui/components/markdown-renderer';
import { I18nProvider } from '../src/ui/i18n';

/** Set in the process of its own, where the page is drawn. */
const ALONE = 'CHAT_QUOTE_ALONE';
const NAME = 'words selected in one stored message go into the draft, unsent';
const CHAT = '33333333-3333-4333-8333-333333333333';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
const turn = (id: string, question: string, answer: string) => ({
  id,
  question,
  answer,
  sources: [],
  provider: 'ollama',
  model: 'small',
  createdAt: 1,
});
const calls: string[] = [];
const answers: Record<string, unknown> = {
  'chat.chat': {
    thread: {
      id: CHAT,
      title: 'Bread',
      pinned: false,
      provider: null,
      model: null,
      createdAt: 1,
      updatedAt: 1,
    },
    turns: [
      turn('first', 'Which bread?', 'Rye needs gentle heat.'),
      turn('second', 'Which oven?', 'A stone oven.'),
    ],
    seen: 'seen',
  },
  'chat.unsent': {
    text: 'My draft',
    whose: 'someone',
    aside: false,
    isSaved: true,
    accounts: 0,
    since: 0,
  },
  'chat.keepUnsent': true,
  'chat.preferred': null,
  'chat.running': [],
};
const box = { x: 0, y: 0, top: 0, left: 0, right: 600, bottom: 600 };
const line = { top: 100, bottom: 120, left: 50, right: 150, width: 100 };
const style = () => ({ getPropertyValue: () => '' });

interface Selected {
  words: string;
  from: Element;
  to: Element;
  /** What is also selected behind the message it began in. */
  rest?: string;
  /** Where its lines stand. */
  lines?: (typeof line)[];
}
let selected: Selected | undefined;
/** Focusing while words are selected would take the cursor out of the field again. */
let focusedTooEarly = false;
Object.assign(window, {
  getComputedStyle: style,
  getSelection: () =>
    selected && {
      isCollapsed: false,
      rangeCount: 1,
      toString: () => selected!.words,
      removeAllRanges: () => {
        selected = undefined;
      },
      getRangeAt: () => ({
        startContainer: selected!.from,
        endContainer: selected!.to,
        getClientRects: () => selected?.lines ?? [line],
        cloneRange: () => ({
          setStartAfter() {},
          toString: () => selected?.rest ?? '',
        }),
      }),
    },
  tuturuuu: {
    call: async (name: string) => {
      calls.push(name);
      return name in answers
        ? { ok: true, value: { value: answers[name] } }
        : { ok: false, why: 'failed' };
    },
    onChange: () => () => {},
    onSave: () => () => {},
    onClear: () => () => {},
  },
});
Object.assign(window.HTMLElement.prototype, {
  focus() {
    if (selected) focusedTooEarly = true;
  },
  scrollIntoView() {},
  getBoundingClientRect: () => ({ ...box, width: 600, height: 600 }),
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
const settle = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

// Another file of this run may have loaded the page without a document, so it gets a new process.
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
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/chat'] }),
    });
    root.render(
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <RouterContextProvider router={router as never}>
          <Talk
            chat={CHAT}
            picked={null}
            onPick={() => {}}
            onOpen={() => {}}
          />
          </RouterContextProvider>
        </QueryClientProvider>
      </I18nProvider>
    );
    const all = (query: string) =>
      [...document.querySelectorAll(query)] as unknown as Element[];
    /** What React has put on this element. The made-up document has no trusted clicks. */
    const propsOf = (element?: Element) => {
      const key = Object.keys(element ?? {}).find((one) =>
        one.startsWith('__reactProps$')
      );
      if (!element || !key) throw new Error('Not drawn by React');
      return Reflect.get(element, key) as {
        value: string;
        style: object;
        onClick(event: object): void;
      };
    };
    const field = () => propsOf(all('textarea')[0]).value;
    const button = () => all('.chat-quote-selected')[0];
    const select = async (next?: Selected) => {
      selected = next;
      document.dispatchEvent(new Event('selectionchange') as never);
      await settle();
    };
    // The words of the answers are drawn by a part that comes late.
    for (
      let round = 0;
      round < 50 && all('.chat-answer > .lumen-markdown').length < 2;
      round += 1
    )
      await settle();
    const [first, second] = all('.chat-answer > .lumen-markdown');
    if (!first || !second) throw new Error('The answers are not there');
    expect(field()).toBe('My draft');
    expect(button()).toBeUndefined();

    // Beside a message, or on into the next one, there is nothing to quote.
    const under = all('.chat-under')[0]!;
    await select({ words: 'small', from: under, to: under });
    expect(button()).toBeUndefined();
    const over = { words: 'heat. Which oven?', from: first, to: second };
    await select({ ...over, rest: 'Which oven?' });
    expect(button()).toBeUndefined();

    // Other words than the ones it was offered for are not taken.
    await select({ words: 'gentle heat', from: first, to: first });
    const old = propsOf(button());
    selected = { words: 'Rye', from: first, to: first };
    old.onClick({});
    await settle();
    expect(field()).toBe('My draft');

    await select({ words: 'gentle heat', from: first, to: first });
    propsOf(button()).onClick({});
    await settle();
    expect(field()).toBe('> gentle heat\n\nMy draft');
    await select();
    expect(button()).toBeUndefined();

    // A person's own question can be quoted as well.
    const own = all('.chat-bubble-own')[1]!;
    await select({ words: 'Which oven?', from: own, to: own });
    propsOf(button()).onClick({});
    await settle();
    expect(field()).toBe('> Which oven?\n\n> gentle heat\n\nMy draft');

    // Code is taken letter for letter, and not read as Markdown.
    const code = 'rows[0] = is ? __init__ : 5';
    await select({ words: code, from: first, to: first });
    propsOf(button()).onClick({});
    await settle();
    expect(field()).toStartWith(`> ${code}\n\n> Which oven?`);
    expect(focusedTooEarly).toBe(false);

    // A line of what comes next does not take the button away from the words.
    const next = { top: 610, bottom: 630, left: 500, right: 550, width: 50 };
    await select({
      words: 'gentle heat',
      from: first,
      to: second,
      lines: [line, next],
    });
    expect(propsOf(button()).style).toEqual({ left: 100, top: 126 });

    expect(calls).not.toContain('chat.ask');
    root.unmount();
    await settle();
  },
  20_000
);
