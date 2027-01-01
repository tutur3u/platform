import { afterAll, beforeAll, expect, test as plain } from 'bun:test';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { useState } from 'react';
import type {
  Card,
  Layout,
  LayoutSnapshot,
} from '../../src/shared/home-layout';

const ALONE = 'EDIT_HOME_ALONE';
const alone = process.env[ALONE] === '1';
const test = plain.skipIf(!alone);

// The dialog looks for a document once, while it loads. Another file of this
// run may have loaded it without one, so these tests get a new process.
plain.skipIf(alone)(
  'Edit Home, in a new process',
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
    expect(news).toContain('4 pass');
  },
  30_000
);

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
/** What was focused last. linkedom keeps no focus of its own. */
let focused = '';
const { prototype } = window.HTMLElement as unknown as {
  prototype: { focus(): void; getAttribute(name: string): string | null };
};
const { focus } = prototype;
const before = new Map<string, PropertyDescriptor | undefined>();
const page: Record<string, unknown> = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  MutationObserver: Observer,
  ResizeObserver: Observer,
  CustomEvent: window.CustomEvent,
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
};
beforeAll(() => {
  if (!alone) return;
  for (const [name, value] of Object.entries(page)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      ...{ configurable: true, writable: true, value },
    });
  }
  prototype.focus = function (this: typeof prototype) {
    focused = this.getAttribute('data-edit') ?? '';
  };
});
afterAll(() => {
  if (!alone) return;
  prototype.focus = focus;
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const CARDS = ['calendar', 'tasks', 'recent'] as const;
const labels = {
  calendar: 'Today',
  tasks: 'Tasks',
  recent: 'Recent',
} as Record<Card, string>;
const START: Layout = CARDS.map((id) => ({ id, wide: false }));

type Kept = LayoutSnapshot;
/** The dialog with a made-up store. `how` says what the next saves do. */
async function aDialog() {
  const { createRoot } = await import('react-dom/client');
  const { EditHome } = await import('../src/ui/routes/own-home/edit-home');
  let kept = { layout: START, revision: '1' } as Kept;
  const now = {
    how: 'saves' as 'saves' | 'fails' | 'unsure' | 'waits',
    saves: 0,
    go: () => {},
  };
  function Home() {
    const [shown, show] = useState(kept);
    return (
      <EditHome
        language="en"
        layout={shown.layout as Layout}
        revision={shown.revision}
        labels={labels}
        rewardsOff={false}
        beforeChange={() => null}
        save={async (next) => {
          now.saves += 1;
          if (now.how === 'waits')
            await new Promise<void>((resolve) => {
              now.go = resolve;
            });
          if (now.how !== 'saves') return null;
          kept = {
            layout: next,
            revision: String(Number(kept.revision) + 1),
          } as Kept;
          return kept;
        }}
        read={async () => (now.how === 'unsure' ? null : kept)}
        show={(layout, revision) => show({ layout, revision } as Kept)}
      />
    );
  }
  const root = createRoot(document.getElementById('root') as never);
  root.render(<Home />);
  await settle();
  const press = async (button: Element | null | undefined) => {
    expect(button).toBeTruthy();
    button?.dispatchEvent(
      new window.Event('click', { bubbles: true, cancelable: true })
    );
    await settle();
  };
  const all = () => [...document.querySelectorAll('button')];
  const called = (name: string) =>
    all().find((one) => one.textContent?.trim() === name);
  await press(document.querySelector('[aria-label="Edit Home"]'));
  return {
    now,
    end: async () => {
      root.unmount();
      await settle();
    },
    press,
    called,
    edit: (name: string) => document.querySelector(`[data-edit="${name}"]`),
    note: () => document.querySelector('[role="status"]')?.textContent,
    order: () => kept.layout?.map(({ id }) => id),
    isOpen: () => document.querySelector('[role="dialog"]') !== null,
  };
}

test('a move is saved, said, and the keyboard stays with its card', async () => {
  const home = await aDialog();
  await home.press(home.edit('up-recent'));
  expect(home.order()).toEqual(['calendar', 'recent', 'tasks']);
  expect(home.note()).toBe('Recent: 2 of 3');
  expect(focused).toBe('up-recent');
  // At the top, up can do no more.
  await home.press(home.edit('up-recent'));
  expect(focused).toBe('down-recent');
  await home.press(home.called('Undo'));
  expect(home.order()).toEqual(['calendar', 'recent', 'tasks']);
  await home.press(home.edit('hide-tasks'));
  expect(home.order()).toEqual(['calendar', 'recent']);
  expect(focused).toBe('add-tasks');
  await home.end();
});

test('a failed save is told, changes nothing and is not repeated', async () => {
  const home = await aDialog();
  home.now.how = 'fails';
  await home.press(home.edit('up-recent'));
  expect(home.note()).toBe('Could not save. Try again.');
  expect(home.order()).toEqual([...CARDS]);
  expect(home.now.saves).toBe(1);
  await home.end();
});

test('a save that nobody can confirm stops every change until a reload', async () => {
  const home = await aDialog();
  home.now.how = 'unsure';
  await home.press(home.edit('up-recent'));
  expect(home.note()).toBe('Could not verify the save. Reload the layout.');
  expect(home.edit('up-recent')?.hasAttribute('disabled')).toBe(true);
  home.now.how = 'saves';
  await home.press(home.called('Reload layout'));
  expect(home.note()).toBe('Layout reloaded.');
  expect(home.now.saves).toBe(1);
  await home.end();
});

test('the dialog stays open while it saves, so a failure is seen', async () => {
  const home = await aDialog();
  home.now.how = 'waits';
  await home.press(home.edit('up-recent'));
  await home.press(home.called('Done'));
  expect(home.isOpen()).toBe(true);
  // Nothing else is sent meanwhile.
  await home.press(home.edit('hide-tasks'));
  expect(home.now.saves).toBe(1);
  home.now.go();
  await settle();
  expect(home.note()).toBe('Could not save. Try again.');
  await home.press(home.called('Done'));
  expect(home.isOpen()).toBe(false);
  await home.end();
});
