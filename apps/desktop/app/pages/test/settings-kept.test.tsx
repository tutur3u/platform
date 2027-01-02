import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import { settingsFound, type SettingsPlace } from '../src/ui/app/settings/list';
import { SettingsNavigation } from '../src/ui/app/settings/navigation';
import { Trying } from '../src/ui/app/settings/trying';
import { en } from '../src/ui/app/texts/whats-new';
import { I18nProvider } from '../src/ui/i18n';
import { en as words } from '../src/ui/i18n/en';

const { window, document } = parseHTML(
  '<!doctype html><html><body><div id="root"></div></body></html>'
);
/** What this Mac keeps, and what it was asked to keep. */
const mac = { kept: {}, takes: true, asked: [] as unknown[] };
Object.assign(window, {
  tuturuuu: {
    call: async (name: string, given: unknown) => {
      if (name === 'settings.facts')
        return { ok: true, value: { kept: mac.kept } };
      if (name !== 'settings.keep' || !mac.takes)
        return { ok: false, why: 'failed' };
      mac.asked.push(given);
      const { name: what, on } = given as { name: string; on: boolean };
      mac.kept = { ...mac.kept, [what]: on };
      return { ok: true, value: null };
    },
    onClear: () => () => {},
    onChange: () => () => {},
  },
});
const pretend = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
};
const before = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  for (const [name, value] of Object.entries(pretend)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
// All test files share one process.
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const text = () => document.body.textContent ?? '';
/** As after a start of the app: nothing is known yet. */
async function open(page: ReactNode) {
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root') as never);
  root.render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        {page}
      </QueryClientProvider>
    </I18nProvider>
  );
  await settle();
  return async () => {
    root.unmount();
    await settle();
  };
}
const press = async (label: string) => {
  const button = [...document.querySelectorAll('button')].find(
    (one) => (one.getAttribute('aria-label') ?? one.textContent) === label
  );
  if (!button) throw new Error(label);
  button.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle();
};

test('the notice about the test app stays closed once somebody closed it', async () => {
  const notice = en['whatsNew.trying'];
  let close = await open(<Trying />);
  expect(text()).toContain(notice);
  // Not taken by this Mac, it is not shown as closed.
  mac.takes = false;
  await press('Close');
  expect(text()).toContain(notice);
  mac.takes = true;
  await press('Close');
  expect(text()).not.toContain(notice);
  expect(mac.asked).toEqual([{ name: 'notice.trying', on: true }]);
  await close();
  close = await open(<Trying />);
  expect(text()).not.toContain(notice);
  await close();
});

test('the groups fold and stay so, and the Library is one of the apps', async () => {
  const has = { lock: true, lumen: false, engine: true, models: true };
  const chosen: string[] = [];
  const list = (typed = '', place?: SettingsPlace) => (
    <SettingsNavigation
      groups={settingsFound(has, typed, (key) => words[key])}
      place={place}
      isSearching={typed !== ''}
      id="list"
      choose={({ id }) => void chosen.push(id)}
    />
  );
  /** The pages in sight. A folded list is still there, but hidden. */
  const inSight = () =>
    [...document.querySelectorAll('.settings-shell-item')]
      .filter((one) => !one.closest('ul[hidden]'))
      .map((one) => one.textContent);
  const lists = () =>
    [...document.querySelectorAll('[aria-expanded]')].map((one) => {
      const pages = document.getElementById(
        one.getAttribute('aria-controls') ?? ''
      );
      const isOpen = one.getAttribute('aria-expanded') === 'true';
      // What a screen reader hears is what is there to see.
      expect(pages?.hasAttribute('hidden')).toBe(!isOpen);
      return [one.textContent, isOpen];
    });
  let close = await open(list());
  expect(lists()).toEqual([
    ...[
      ['Tuturuuu', true],
      ['Your account', true],
      ['AI', true],
    ],
    ...[
      ['Apps', true],
      // The long list of the Library opens only when somebody asks.
      ['Library', false],
      ['Information', true],
    ],
  ]);
  expect(inSight()).toContain('Tasks');
  expect(inSight()).not.toContain('Projects');
  await press('Library');
  expect(inSight()).toContain('Projects');
  await press('Library');
  await close();
  // Whoever folds the Library finds it folded again.
  close = await open(list());
  expect(inSight()).not.toContain('Projects');
  await press('Library');
  await press('Projects');
  expect(chosen).toEqual(['projects']);
  await press('Your account');
  expect(inSight()).not.toContain('Notifications');
  await close();
  // After a restart the groups are as somebody left them, and the long list of
  // the Library is folded again.
  close = await open(list());
  expect(inSight()).not.toContain('Projects');
  expect(inSight()).not.toContain('Notifications');
  await press('Library');
  expect(inSight()).toContain('Projects');
  // The apps fold with everything inside.
  await press('Apps');
  expect(inSight()).not.toContain('Projects');
  expect(inSight()).not.toContain('Tasks');
  await close();
  // A link leads to a page in it, also while the apps are folded.
  const [projects] = settingsFound(has, 'Projects', (key) => words[key])
    .flatMap(({ places }) => places)
    .filter(({ id }) => id === 'projects');
  close = await open(list('', projects));
  expect(inSight()).toContain('Projects');
  // It can still be folded there, and the closed list shows where the page is.
  await press('Library');
  expect(inSight()).not.toContain('Projects');
  await close();
  close = await open(list());
  expect(inSight()).not.toContain('Tasks');
  await press('Apps');
  await close();
  // What was typed is found in a folded list, too.
  close = await open(list('Notifications'));
  expect(inSight()).toContain('Notifications');
  expect(lists()).toEqual([]);
  await close();
  close = await open(list('Projects'));
  expect(inSight()).toContain('Projects');
  await close();
});
