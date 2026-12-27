import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Settings2 } from '@tuturuuu/icons/lucide';
import { parseHTML } from 'linkedom';
import { Suspense, useEffect, useState } from 'react';
import type { SettingsPlace } from '../src/ui/app/settings/list';
import { InBar } from '../src/ui/app/settings/in-bar';
import { I18nProvider } from '../src/ui/i18n';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div><div id="bar"></div></body></html>'
);
const before = new Map<string, PropertyDescriptor | undefined>();
const page = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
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

/** Which page was loaded, and which one began to do something. */
const loaded: string[] = [];
const ran: string[] = [];
let made = 0;
const place = (id: string): SettingsPlace => ({
  ...{ id, name: 'place.about', words: 'place.words.about' },
  ...{ group: 'tuturuuu', icon: Settings2 },
  page: async () => {
    loaded.push(id);
    return {
      default: function Made({ part }: { part?: string }) {
        const [number] = useState(() => (made += 1));
        const [first] = useState(part);
        useEffect(() => void ran.push(id), []);
        return (
          <p data-number={number}>
            {id} {first}
            <InBar>filter of {id}</InBar>
          </p>
        );
      },
    };
  },
});

test('every page is built behind the open one, and a click only shows it', async () => {
  const { createRoot } = await import('react-dom/client');
  const { BuiltPages } = await import('../src/ui/app/settings/built-pages');
  const [one, two, three] = ['one', 'two', 'three'].map(place) as [
    SettingsPlace,
    SettingsPlace,
    SettingsPlace,
  ];
  const root = createRoot(document.getElementById('root') as never);
  const bar = document.getElementById('bar') as never as HTMLElement;
  const show = async (shown: SettingsPlace, part?: string) => {
    root.render(
      <I18nProvider>
        <Suspense fallback={null}>
          <BuiltPages
            {...{ here: [one, two, three], shown, part, bar }}
            titleId="title"
          />
        </Suspense>
      </I18nProvider>
    );
    await settle();
  };
  /** The pages that are there, and whether each can be seen. */
  const seen = () =>
    Object.fromEntries(
      [...document.querySelectorAll('.settings-shell-scroll')].map((it) => [
        it.querySelector('p')?.textContent?.trim(),
        !it.getAttribute('style')?.includes('none'),
      ])
    );
  const numberOf = (id: string) =>
    [...document.querySelectorAll('p')]
      .find((it) => it.textContent?.startsWith(id))
      ?.getAttribute('data-number');

  await show(one);
  expect(seen()).toEqual({ one: true, two: false, three: false });
  expect(loaded.sort()).toEqual(['one', 'three', 'two']);
  // A hidden page does nothing, and has nothing in the bar.
  expect(ran).toEqual(['one']);
  expect(bar.textContent).toBe('filter of one');
  expect(document.querySelectorAll('[data-page]').length).toBe(1);

  const [first, second] = [numberOf('one'), numberOf('two')];
  await show(two);
  expect(seen()).toEqual({ one: false, two: true, three: false });
  expect(numberOf('two')).toBe(second);
  expect(loaded.length).toBe(3);
  expect(ran).toEqual(['one', 'two']);
  expect(bar.textContent).toBe('filter of two');
  expect(
    document.getElementById('title')?.parentElement?.textContent
  ).toContain('two');
  // The page that was left is a new one, so it opens at its top.
  expect(numberOf('one')).not.toBe(first);

  // A page that looks only once at its part still gets it.
  await show(three, 'icons');
  expect(seen()).toEqual({ one: false, two: false, 'three icons': true });
  await show(one);
  expect(seen()).toEqual({ one: true, two: false, three: false });
  root.unmount();
  await settle();
});
