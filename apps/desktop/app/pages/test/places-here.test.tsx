import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import type { OwnAnswer } from '../../src/shared/own-calls';
import type { Place, Read, Source } from '../../src/shared/places/contract';
import { Boundary } from '../src/ui/app/boundary';
import { I18nProvider } from '../src/ui/i18n';
import {
  followPlace,
  type Here,
  isMac,
  nextHere,
  PlacedPage,
  usePlaceHere,
} from '../src/ui/places/here';
import { WORKSPACE_PAGES } from '../src/ui/places/pages';

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const placeOf = (word: string): Read<Place> => ({
  is: 'here',
  value: { word, is: 'workspace', name: `Team ${word}` },
});

/** Draws it in a made-up window. The result has what is seen, and the end. */
async function draw(what: ReactNode) {
  const { window, document } = parseHTML(
    '<html><body><div id="root"></div></body></html>'
  );
  const globals = {
    ...{ window, document, HTMLElement: window.HTMLElement },
    navigator: { language: 'en', onLine: true, userAgent: '' },
  };
  const before = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(globals)) {
    before.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      ...{ configurable: true, writable: true, value },
    });
  }
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root') as never);
  root.render(<I18nProvider>{what}</I18nProvider>);
  await pause(60);
  return {
    seen: () => document.body.textContent ?? '',
    click: () => document.querySelector('button')?.click(),
    async close() {
      root.unmount();
      await pause(0);
      for (const [key, was] of before) {
        if (was) Object.defineProperty(globalThis, key, was);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

test('an app that is off is on this Mac, and asks nothing', async () => {
  const asked: string[] = [];
  const by = async (name: string): Promise<OwnAnswer> => {
    asked.push(name);
    return { ok: true, value: placeOf('one') };
  };
  const seen: Here[] = [];
  function Made({ app }: { app: string | undefined }) {
    const { here, again } = usePlaceHere(app, by);
    seen.push(here);
    return (
      <button type="button" onClick={again}>
        {app}
      </button>
    );
  }
  for (const app of ['tasks', 'contacts', 'tools', undefined]) {
    const page = await draw(<Made app={app} />);
    page.click();
    await pause(20);
    await page.close();
  }
  expect(seen.length).toBeGreaterThanOrEqual(4);
  expect(seen.every(isMac)).toBe(true);
  expect(asked).toEqual([]);
});

test('an open page keeps its place, and a closed one takes the next', () => {
  const closed: Here = { is: 'closed', why: 'offline' };
  expect(nextHere(null, placeOf('one'))).toEqual(placeOf('one'));
  expect(nextHere(closed, placeOf('one'))).toEqual(placeOf('one'));
  expect(nextHere(placeOf('one'), placeOf('two'))).toEqual(placeOf('one'));
  expect(nextHere(placeOf('one'), closed)).toEqual(placeOf('one'));
});

test('after a change of account, nothing of the person before is shown', async () => {
  const told: Here[] = [];
  const waiting: ((read: Read<Place>) => void)[] = [];
  let change = () => {};
  let clear: (reason?: 'account') => void = () => {};
  const end = followPlace(
    () => new Promise((resolve) => void waiting.push(resolve)),
    (here) => void told.push(here),
    {
      onChange(run) {
        change = run;
        return () => {};
      },
      onClear(run) {
        clear = run;
        return () => {};
      },
    }
  );
  waiting[0]?.(placeOf('anna'));
  await pause(0);
  expect(told).toEqual([placeOf('anna')]);
  change();
  clear('account');
  // The page is empty at once, and a late answer for Anna doesn't fill it.
  expect(told.at(-1)).toBeNull();
  waiting[1]?.(placeOf('anna'));
  await pause(0);
  expect(told).toEqual([placeOf('anna'), null]);
  change();
  waiting[2]?.(placeOf('ben'));
  await pause(0);
  expect(told.at(-1)).toEqual(placeOf('ben'));
  change();
  end();
  waiting[3]?.(placeOf('ben'));
  await pause(0);
  expect(told).toHaveLength(3);
});

test('a workspace that is closed says why, and a click asks again', async () => {
  let asks = 0;
  const here: Here = { is: 'closed', why: 'no-access' };
  const page = await draw(
    <PlacedPage app="tasks" here={here} again={() => void (asks += 1)} />
  );
  try {
    expect(page.seen()).toContain('You can’t open this workspace');
    page.click();
    expect(asks).toBe(1);
  } finally {
    await page.close();
  }
});

test('a workspace page is drawn once it is loaded, and a failed one is loaded anew', async () => {
  const pages = WORKSPACE_PAGES as Record<string, unknown>;
  let loads = 0;
  const Made = ({ source }: { source: Source }) => (
    <p>Page of {source.place.name}</p>
  );
  pages['made-up'] = async () => {
    loads += 1;
    if (loads === 1) throw new Error('Not loaded');
    return Made;
  };
  let again = () => {};
  const page = await draw(
    <Boundary
      failed={(run) => {
        again = run;
        return <p>Not loaded</p>;
      }}
    >
      <PlacedPage app="made-up" here={placeOf('one')} again={() => {}} />
    </Boundary>
  );
  try {
    expect(page.seen()).toContain('Not loaded');
    again();
    await pause(60);
    expect(page.seen()).toContain('Page of Team one');
    expect(loads).toBe(2);
  } finally {
    delete pages['made-up'];
    await page.close();
  }
});
