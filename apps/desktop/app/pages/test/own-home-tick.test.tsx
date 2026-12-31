import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { parseHTML } from 'linkedom';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { USUAL_LOCAL } from '../../src/shared/choices/calls';
import type { HomeHere } from '../../src/shared/home';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { en } from '../src/ui/app/texts/own-home';
import { I18nProvider } from '../src/ui/i18n';
import { useTick } from '../src/ui/routes/own-home/tick';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body></body></html>'
);
type Call = { name: string; value: unknown };
let calls: Call[] = [];
let answer: (name: string) => Promise<OwnAnswer> | OwnAnswer = () => ({
  ok: false,
  why: 'failed',
});
const before = new Map<string, PropertyDescriptor | undefined>();
const globals = {
  window: Object.assign(window, {
    tuturuuu: {
      call: async (name: string, value: unknown) => {
        calls.push({ name, value });
        return answer(name);
      },
    },
  }),
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (timer: ReturnType<typeof setTimeout>) =>
    clearTimeout(timer),
};
beforeAll(() => {
  for (const [name, value] of Object.entries(globals)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
afterAll(async () => {
  // React and the toasts still finish something after the last page is gone.
  await settle();
  for (const [name, desc] of before)
    if (desc) Object.defineProperty(globalThis, name, desc);
    else Reflect.deleteProperty(globalThis, name);
});

const HERE: HomeHere = {
  ...{ signedIn: false, hasChat: false, lists: [], note: null },
  choices: { ...USUAL_LOCAL, 'tasks.sounds': 'no' },
};
const TASK = { key: 'task-1', name: 'Tidy photos', subtasks: { done: 1, all: 3 } };
const ASKED = { session: 'current', id: TASK.key };
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

type Props = {
  children?: ReactNode;
  onClick?: () => void;
  onOpenChange?: (isOpen: boolean) => void;
};
/** The part of the question that says exactly this. */
function button(node: ReactNode, words: string): ReactElement<Props> | null {
  if (Array.isArray(node)) {
    for (const one of node) {
      const found = button(one, words);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Props>(node)) return null;
  return node.props.children === words
    ? node
    : button(node.props.children, words);
}

/** The tick of Home, with `below` subtasks still to do. The window check does the real clicks. */
async function aTick(below: number | Promise<OwnAnswer>) {
  const { createRoot } = await import('react-dom/client');
  calls = [];
  answer = (name) => {
    if (name === 'home.below')
      return typeof below === 'number' ? { ok: true, value: below } : below;
    if (name === 'home.finish')
      return { ok: true, value: { at: 1_798_600_000_123, tasks: below } };
    return { ok: true, value: null };
  };
  let now: ReturnType<typeof useTick> | null = null;
  function Tick() {
    now = useTick(HERE, 'current');
    return null;
  }
  const root = createRoot(document.createElement('div'));
  root.render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <Tick />
      </QueryClientProvider>
    </I18nProvider>
  );
  await settle();
  const seen = () => {
    if (!now) throw new Error('The tick was not drawn');
    return now;
  };
  return {
    question: () => seen().question,
    stop: () => root.unmount(),
    async tick() {
      seen().tick(TASK);
      await settle();
    },
    async press(words: string) {
      const onClick = button(seen().question, words)?.props.onClick;
      if (!onClick) throw new Error(`No button says ${words}`);
      onClick();
      await settle();
    },
  };
}
const names = () => calls.map(({ name }) => name);

test('asks what is below first, and finishes nothing before the answer', async () => {
  const gate: { open: (answer: OwnAnswer) => void } = { open: () => {} };
  const home = await aTick(
    new Promise<OwnAnswer>((resolve) => {
      gate.open = resolve;
    })
  );
  await home.tick();
  expect(calls).toEqual([{ name: 'home.below', value: ASKED }]);
  expect(home.question()).toBeNull();
  gate.open({ ok: true, value: 2 });
  await settle();
  expect(home.question()).not.toBeNull();
  expect(names()).toEqual(['home.below']);
  home.stop();
});

test('with nothing left below, the task is done without a question', async () => {
  const home = await aTick(0);
  await home.tick();
  expect(home.question()).toBeNull();
  expect(calls).toEqual([
    { name: 'home.below', value: ASKED },
    { name: 'home.done', value: { ...ASKED, done: true } },
  ]);
  home.stop();
});

test('"Finish all" finishes this task, and Undo opens it again by the exact time', async () => {
  const home = await aTick(2);
  await home.tick();
  await home.press(en['ownHome.finishAll']);
  expect(calls.slice(1)).toEqual([{ name: 'home.finish', value: ASKED }]);
  expect(home.question()).toBeNull();
  const said = toast.getHistory().at(-1);
  if (!said || !('action' in said)) throw new Error('Nothing was said');
  expect(String(said.title)).toContain(TASK.name);
  const { onClick } = said.action as unknown as { onClick: () => void };
  onClick();
  await settle();
  expect(calls.slice(2)).toEqual([
    { name: 'home.reopen', value: { ...ASKED, at: 1_798_600_000_123 } },
  ]);
  home.stop();
});

test('Cancel finishes nothing', async () => {
  const home = await aTick(2);
  await home.tick();
  const question = home.question();
  if (!isValidElement<Props>(question)) throw new Error('No question');
  // The dialog's own Cancel and Escape both end here.
  question.props.onOpenChange?.(false);
  await settle();
  expect(home.question()).toBeNull();
  expect(names()).toEqual(['home.below']);
  home.stop();
});

test('"Only this task" leaves what is below as it is', async () => {
  const home = await aTick(2);
  await home.tick();
  await home.press(en['ownHome.finishOne']);
  expect(calls.slice(1)).toEqual([
    { name: 'home.done', value: { ...ASKED, done: true } },
  ]);
  home.stop();
});
