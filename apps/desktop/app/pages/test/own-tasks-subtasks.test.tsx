import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { parseHTML } from 'linkedom';
import {
  createRef,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { en } from '../src/ui/app/texts/own-home';
import { en as tasks } from '../src/ui/app/texts/tasks';
import { I18nProvider } from '../src/ui/i18n';
import type { Task, TaskRow } from '../src/ui/routes/own-tasks/calls';
import { NewTask } from '../src/ui/routes/own-tasks/new-task';
import { firstDue } from '../src/ui/routes/own-tasks/rows';
import {
  SubtaskFold,
  SubtaskList,
} from '../src/ui/routes/own-tasks/subtasks';
import {
  type Begun,
  type OpenTask,
  TaskForm,
} from '../src/ui/routes/own-tasks/task-form';
import { BeforeFirst } from '../src/ui/routes/own-tasks/task-picker';
import { useTick } from '../src/ui/routes/own-tasks/tick';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body></body></html>'
);
type Call = { name: string; value: unknown };
let calls: Call[] = [];
let answers: Record<string, OwnAnswer> = {};
const say = (value: unknown): OwnAnswer => ({ ok: true, value });
const before = new Map<string, PropertyDescriptor | undefined>();
/** The fields ask for these. The pretend document measures and checks nothing. */
Object.getPrototypeOf(document.createElement('input')).setCustomValidity =
  () => {};
Object.assign(window.HTMLElement.prototype, { focus() {} });
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const globals = {
  window: Object.assign(window, {
    tuturuuu: {
      call: async (name: string, value: unknown) => {
        calls.push({ name, value });
        return answers[name] ?? say(null);
      },
    },
  }),
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  HTMLFormElement: window.HTMLFormElement,
  DocumentFragment: function Fragment() {
    return document.createDocumentFragment();
  },
  ResizeObserver: Watcher,
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (timer: ReturnType<typeof setTimeout>) =>
    clearTimeout(timer),
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
beforeAll(() => {
  for (const [name, value] of Object.entries(globals)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
afterAll(async () => {
  await settle();
  for (const [name, desc] of before)
    if (desc) Object.defineProperty(globalThis, name, desc);
    else Reflect.deleteProperty(globalThis, name);
});

const row = (id: string, more: Partial<TaskRow> = {}): TaskRow => ({
  ...{ id, name: id, list: 'home', priority: null },
  ...{ start: null, end: null, completed: null },
  ...more,
});
const TRIP = row('Trip', { subtasks: 3, subtasksDone: 1 });
const OPEN: Task = {
  ...{ id: 'Trip', name: 'Trip', list: 'home', priority: null },
  ...{ start: null, end: null, completed: null },
  ...{ description: '', deleted_at: null },
};

/** A call that fails is asked only once. */
const NEVER_AGAIN = { defaultOptions: { queries: { retry: false } } };
async function drawn(node: ReactNode, client = new QueryClient(NEVER_AGAIN)) {
  const { createRoot } = await import('react-dom/client');
  const place = document.createElement('div');
  const root = createRoot(place);
  root.render(
    <I18nProvider>
      <QueryClientProvider client={client}>{node}</QueryClientProvider>
    </I18nProvider>
  );
  await settle();
  return { place, stop: () => root.unmount() };
}

type Props = {
  children?: ReactNode;
  onClick?: () => void;
  onOpenChange?: (isOpen: boolean) => void;
};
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

async function aTick(openBelow: OwnAnswer) {
  calls = [];
  answers = { openBelow, finishAll: say({ at: 1_798_600_000_123, tasks: 2 }) };
  let now: ReturnType<typeof useTick> | null = null;
  function Tick() {
    now = useTick({ place: null, refresh: async () => {}, play: () => {} });
    return null;
  }
  const { stop } = await drawn(<Tick />);
  const seen = () => {
    if (!now) throw new Error('The tick was not drawn');
    return now;
  };
  return {
    stop,
    question: () => seen().question,
    async tick(task = TRIP, done = true) {
      await seen().tick(task, done);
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

test('a task with open subtasks is not finished before the answer', async () => {
  const page = await aTick(say(2));
  await page.tick();
  expect(names()).toEqual(['openBelow']);
  const question = page.question();
  if (!isValidElement<Props>(question)) throw new Error('No question');
  question.props.onOpenChange?.(false);
  await settle();
  expect(page.question()).toBeNull();
  expect(names()).toEqual(['openBelow']);
  page.stop();
});

test('"Only this task" finishes one, "Finish all" finishes all, and Undo opens exactly those', async () => {
  const page = await aTick(say(2));
  await page.tick();
  await page.press(en['ownHome.finishOne']);
  expect(calls.slice(1)).toEqual([
    { name: 'done', value: { id: 'Trip', done: true } },
  ]);
  calls = [];
  await page.tick();
  await page.press(en['ownHome.finishAll']);
  expect(calls.slice(1)).toEqual([{ name: 'finishAll', value: { id: 'Trip' } }]);
  const said = toast.getHistory().at(-1);
  if (!said || !('action' in said)) throw new Error('Nothing was said');
  (said.action as unknown as { onClick: () => void }).onClick();
  await settle();
  expect(calls.slice(2)).toEqual([
    { name: 'openAgain', value: { id: 'Trip', at: 1_798_600_000_123 } },
  ]);
  page.stop();
});

test('if nobody can say what is below, nothing is finished', async () => {
  for (const answer of [{ ok: false, why: 'failed' } as const, say(null)]) {
    const page = await aTick(answer);
    await page.tick();
    expect(names()).toEqual(['openBelow']);
    expect(page.question()).toBeNull();
    page.stop();
  }
});

test('without subtasks, or to open it again, nobody is asked', async () => {
  const page = await aTick(say(2));
  await page.tick(row('Tea'));
  await page.tick(TRIP, false);
  expect(calls).toEqual([
    { name: 'done', value: { id: 'Tea', done: true } },
    { name: 'done', value: { id: 'Trip', done: false } },
  ]);
  page.stop();
});

test('the row says how many are done and how many are late', async () => {
  const { place, stop } = await drawn(
    <SubtaskFold task={TRIP} isOut={false} late={1} toggle={() => {}} />
  );
  const fold = place.querySelector('button');
  expect(fold?.getAttribute('aria-expanded')).toBe('false');
  expect(fold?.getAttribute('aria-label')).toBe(
    'Subtasks of “Trip”: 1 of 3, 1 late'
  );
  stop();
  const none = await drawn(
    <SubtaskFold task={row('Tea')} isOut={false} late={0} toggle={() => {}} />
  );
  expect(none.place.querySelector('button')).toBeNull();
  none.stop();
});

test('the open task shows its subtasks and what it is a part of', async () => {
  answers = {
    subtasks: say([row('Pack', { parent: 'Trip', completed: 5 }), row('Pay')]),
    read: say({ ...OPEN, parent: 'Year', parentName: 'Year' }),
  };
  const { place, stop } = await drawn(
    <SubtaskList
      ref={createRef<Begun>()}
      place={null}
      task={OPEN}
      lists={[]}
      now={new Date()}
      changed={() => {}}
      open={() => {}}
      tick={() => {}}
      added={() => {}}
    />
  );
  expect(place.textContent).toContain('Part of “Year”');
  expect(place.textContent).toContain('1 of 2');
  expect(
    [...place.querySelectorAll('[data-task]')].map((one) => one.textContent)
  ).toEqual(['Pack', 'Pay']);
  stop();
});

test('a begun subtask is added when the person leaves, and never by news', async () => {
  const asked: string[] = [];
  let isAdded = false;
  const form = createRef<OpenTask>();
  const begun = {
    current: {
      isWaiting: () => !isAdded,
      add: async () => {
        asked.push('add');
        return isAdded;
      },
    } satisfies Begun,
  };
  const { stop } = await drawn(
    <TaskForm
      ref={form}
      begun={begun}
      place={null}
      task={OPEN}
      lists={[]}
      onSaved={() => {}}
      onClose={() => {}}
      onRemove={() => {}}
      onDiscard={() => {}}
    />
  );
  expect(await form.current?.flush(true, false)).toBe(true);
  expect(asked).toEqual([]);
  expect(form.current?.isWaiting()).toBe(true);
  // It could not be added, so the page stays.
  expect(await form.current?.flush()).toBe(false);
  isAdded = true;
  expect(await form.current?.flush()).toBe(true);
  expect(form.current?.isWaiting()).toBe(false);
  stop();
});

test('a new subtask goes below its task, and the app chooses the list', async () => {
  calls = [];
  answers = { add: say({ ...OPEN, id: 'new', name: 'Pack', isFirst: true }) };
  const fresh = new NewTask();
  fresh.write({ name: 'Pack', parent: 'Trip' });
  let isFirst: boolean | undefined;
  const added = (task: { isFirst?: boolean }) => {
    isFirst = task.isFirst;
  };
  expect(await fresh.add({ place: null, lists: [], added })).toBe(true);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.value).toMatchObject({
    ...{ kind: 'task', parent: 'Trip' },
    fields: { name: 'Pack', list: null },
  });
  expect(isFirst).toBe(true);
});

test('a task stands where its first folded-in date belongs', () => {
  const waits = new Map([['Trip', [row('Pack', { end: 5 }), row('Pay')]]]);
  expect(firstDue(TRIP, waits, () => true)).toBe(5);
  expect(firstDue({ ...TRIP, end: 3 }, waits, () => true)).toBe(3);
  expect(firstDue(TRIP, waits, ({ id }) => id !== 'Pack')).toBeNull();
});

test('what the first subtask means is said before it, and not after', async () => {
  for (const [has, words] of [
    [false, tasks['ownTasks.beforeFirst']],
    [true, ''],
  ] as const) {
    answers = { hasSubtasks: say(has) };
    const { place, stop } = await drawn(<BeforeFirst />);
    expect(place.textContent).toBe(words);
    stop();
  }
  // Nobody can say it, so that is said instead.
  answers = { hasSubtasks: { ok: false, why: 'failed' } };
  const { place, stop } = await drawn(<BeforeFirst />);
  expect(place.textContent).toBe(tasks['ownTasks.why.failed']);
  stop();
});

test('nothing is added before it is known what a first subtask means', async () => {
  let isKnown = (_: OwnAnswer) => {};
  calls = [];
  answers = {
    hasSubtasks: new Promise<OwnAnswer>((done) => {
      isKnown = done;
    }) as unknown as OwnAnswer,
    add: say({ ...OPEN, id: 'new', name: 'Pack', isFirst: true }),
  };
  const client = new QueryClient(NEVER_AGAIN);
  const list = createRef<Begun>();
  let wasAdded = 0;
  const node = (
    <SubtaskList
      ref={list}
      place={null}
      task={OPEN}
      lists={[]}
      now={new Date()}
      changed={() => {}}
      open={() => {}}
      tick={() => {}}
      added={() => {
        wasAdded += 1;
      }}
    />
  );
  const { place, stop } = await drawn(node, client);
  const field = place.querySelector('input') as unknown as HTMLInputElement;
  const key = Object.keys(field).find((one) => one.startsWith('__reactProps'));
  const props = () =>
    (field as unknown as Record<string, {
      onChange(event: unknown): void;
      onKeyDown(event: unknown): void;
    }>)[key ?? ''];
  const enter = () =>
    props()?.onKeyDown({
      ...{ key: 'Enter', nativeEvent: {}, preventDefault() {} },
    });
  const sent = () => calls.filter(({ name }) => name === 'add').length;
  props()?.onChange({ target: { value: 'Pack' } });
  await settle();
  enter();
  await settle();
  // The page doesn't leave it behind either.
  expect(await list.current?.add()).toBe(false);
  expect(list.current?.isWaiting()).toBe(true);
  expect([sent(), wasAdded]).toEqual([0, 0]);
  isKnown(say(false));
  await settle();
  expect(place.textContent).toContain(tasks['ownTasks.beforeFirst']);
  enter();
  await settle();
  expect([sent(), wasAdded]).toEqual([1, 1]);
  stop();
  // Opened again at once, it is not said a second time.
  answers = { hasSubtasks: new Promise(() => {}) as unknown as OwnAnswer };
  const again = await drawn(<BeforeFirst />, client);
  expect(again.place.textContent).toBe('');
  again.stop();
});
