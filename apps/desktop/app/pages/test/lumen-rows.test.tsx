import { expect, test } from 'bun:test';
import Data from '../src/ui/app/settings/data';
import Datasets from '../src/ui/app/settings/datasets';
import History, { whatWords } from '../src/ui/app/settings/history';
import { SETTINGS, settingsHere } from '../src/ui/app/settings/list';
import {
  askLumen,
  lumenQueries,
  readWords,
} from '../src/ui/app/settings/lumen-calls';
import { changeWords } from '../src/ui/app/settings/lumen-change';
import Profile from '../src/ui/app/settings/profile';
import Projects from '../src/ui/app/settings/projects';
import { en, vi } from '../src/ui/app/texts/lumen-rows';
import { lumenPage } from './lumen-rows-page';

const project = { id: 'p1', name: 'Bakery' };
const projects = {
  workspaces: [
    {
      ...{ id: 'w1', name: 'Home' },
      projects: [{ ...project, isSample: false }],
    },
    { id: 'w2', name: 'Spare', projects: [] },
  ],
  ...{ opens: 'p1', start: 'last' as const, deleted: [] },
};
const datasets = {
  project,
  datasets: [
    {
      ...{ id: 'd1', name: 'Orders', count: 3 },
      fields: [
        { label: 'Bread', type: 'text' },
        { label: 'Price', type: 'number' },
      ],
    },
  ],
};
const data = {
  project,
  backups: [{ createdAt: Date.UTC(2026, 0, 2), size: 2_500_000 }],
  keeps: [
    { what: 'logs' as const, keep: 30 },
    { what: 'chat' as const, keep: 'forever' as const },
  ],
};
const history = {
  project,
  events: [
    {
      ...{ at: Date.UTC(2026, 0, 2), by: 'model' as const },
      ...{ what: 'something.new', isDone: false },
    },
    {
      ...{ at: Date.UTC(2026, 0, 3), by: 'user' as const },
      ...{ what: 'something.else', isDone: null },
    },
  ],
  hasMore: true,
};
const profile = {
  project,
  me: {
    ...{ name: 'Sam', role: null, about: null, goals: null },
    ...{ focus: null, people: null, preferences: null },
  },
  complete: 14,
};

const PAGES = [
  ['projects', Projects, projects, ['Home', 'Bakery', 'Spare']],
  ['datasets', Datasets, datasets, ['Orders', 'Bread, Price']],
  ['data', Data, data, ['Bakery']],
  ['history', History, history, ['Bakery']],
  ['profile', Profile, profile, ['Sam', 'Bakery']],
] as const;
/** Every text of a person that the pages above show. */
const PERSONAL = ['Home', 'Bakery', 'Spare', 'Orders', 'Bread', 'Sam'];

const { app, mount, settle } = lumenPage();
const byName = (name: string) => ({
  ok: true,
  value:
    name === 'settings.startEngine' ? true : name === 'settings.facts'
      ? { hasEngine: true, engineRunning: true }
      : {
          value: PAGES.find(([page]) => name === `lumenSettings.${page}`)?.[2],
        },
});

test('each page shows what was read, with its line, in both languages', async () => {
  app.answer = byName;
  for (const [name, Page, , shown] of PAGES)
    for (const [language, words] of [
      ['en', en],
      ['vi', vi],
    ] as const) {
      app.navigator.language = language;
      const page = await mount(Page);
      for (const text of shown) expect(page.html()).toContain(text);
      const line = words[`lumenRows.${name}.line`];
      expect(page.html()).toContain(line.split('“')[0] ?? line);
      await page.end();
    }
}, 20_000);

test('a failed read says why, and never shows an empty list', async () => {
  app.navigator.language = 'en';
  app.answer = (name) => name === 'settings.startEngine' ? byName(name) : ({ ok: true, value: { code: 'offline' } });
  for (const [, Page] of PAGES) {
    const page = await mount(Page);
    expect(page.html()).toContain('Tuturuuu isn’t ready');
    expect(page.html()).not.toContain('settings-section');
    await page.end();
  }
}, 20_000);

test('after a lock no text is left in the page or in memory', async () => {
  for (const [, Page] of PAGES) {
    app.answer = byName;
    const page = await mount(Page);
    // A locked app refuses every question, and then says to drop what is kept.
    app.answer = () => ({ ok: false, why: 'failed' });
    app.clear();
    await settle();
    for (const text of PERSONAL) {
      expect(page.html()).not.toContain(text);
      expect(page.kept()).not.toContain(text);
    }
    // Open again, the app says that something changed, and the page asks anew.
    app.answer = byName;
    await page.client.invalidateQueries({ queryKey: ['settings-mac'] });
    await settle();
    expect(page.html()).toContain('Bakery');
    await page.end();
  }
}, 20_000);

test('it listens for a lock before it asks for the first time', async () => {
  app.answer = byName;
  const page = await mount(Projects);
  expect(app.steps).toEqual(['listens', 'lumenSettings.projects', 'listens', 'settings.startEngine']);
  await page.end();
});

/** Holds each answer back until the test lets it come. */
function heldBack() {
  const waiting: ((answer: unknown) => void)[] = [];
  app.answer = () => new Promise((resolve) => waiting.push(resolve));
  return waiting;
}

test('an answer to a question from before a lock is thrown away', async () => {
  for (const leaves of [false, true]) {
    const waiting = heldBack();
    const page = await mount(Projects);
    const first = waiting[0];
    if (leaves) await page.show('hidden');
    else app.clear();
    await settle();
    first?.(byName('lumenSettings.projects'));
    await settle();
    expect(page.html()).not.toContain('Bakery');
    expect(page.kept()).not.toContain('Bakery');
    await page.end();
  }
});

test('built behind another page first, it asks when it is opened', async () => {
  for (const [, Page] of PAGES) {
    app.answer = byName;
    const page = await mount(Page, 'hidden');
    expect(app.asked).toEqual([]);
    await page.show('visible');
    expect(page.html()).toContain('Bakery');
    await page.end();
  }
}, 20_000);

test('left and opened again, it asks again and shows what there is', async () => {
  for (const [name, Page] of PAGES)
    for (const first of ['read', 'failed'] as const) {
      app.answer =
        first === 'read' ? byName : () => ({ ok: false, why: 'failed' });
      const page = await mount(Page);
      // Both ways back: the same page, and one built anew behind another.
      for (const build of [0, 1]) {
        await page.show('hidden', build);
        app.answer = byName;
        app.asked.length = 0;
        await page.show('visible', build);
        expect(app.asked.map((call) => call.name).sort()).toEqual([`lumenSettings.${name}`, 'settings.startEngine']);
        expect(page.html()).toContain('Bakery');
      }
      await page.end();
    }
}, 40_000);

test('a page behind another one keeps no text', async () => {
  app.answer = byName;
  for (const [, Page] of PAGES) {
    const page = await mount(Page);
    await page.show('hidden');
    for (const text of PERSONAL) {
      expect(page.html()).not.toContain(text);
      expect(page.kept()).not.toContain(text);
    }
    await page.end();
  }
}, 20_000);

test('a change nobody knows the result of does not look done', async () => {
  app.navigator.language = 'en';
  app.answer = byName;
  const page = await mount(History);
  expect(page.html()).toContain(en['lumenRows.notKnown']);
  expect(page.html()).toContain(en['lumenRows.notDone']);
  await page.end();
});

test('an unknown result alone is not said to be a refusal', async () => {
  app.navigator.language = 'en';
  const unknown = { ...history, events: history.events.slice(1) };
  app.answer = () => ({ ok: true, value: { value: unknown } });
  const page = await mount(History);
  expect(page.html()).toContain(en['lumenRows.notKnown']);
  expect(page.html()).not.toContain(en['lumenRows.notDone']);
  await page.end();
});

test('what the history can’t name, and a code nobody knows, have words', () => {
  expect(whatWords('something.new')).toBe('lumenRows.what.other');
  expect(readWords('offline')).toBe('lumenRows.code.offline');
  expect(readWords('something_new')).toBe('lumenRows.code.failed');
  expect(changeWords('failed')).toBe('lumenRows.change.failed');
  expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
});

test('a call that did not arrive is a code', async () => {
  app.answer = () => ({ ok: false, why: 'failed' });
  expect(await askLumen('lumenSettings.projects')).toEqual({ code: 'failed' });
});

test('the five pages are listed only with the packaged engine', () => {
  const ids = PAGES.map(([name]) => name as string).sort();
  const listed = (engine: boolean) =>
    settingsHere({ lock: false, lumen: !engine, engine })
      .map(({ id }) => id)
      .filter((id) => ids.includes(id))
      .sort();
  expect(listed(true)).toEqual(ids);
  expect(listed(false)).toEqual([]);
  expect(new Set(SETTINGS.map(({ id }) => id)).size).toBe(SETTINGS.length);
});

test('a failed change has its own words, and a no has none', () => {
  expect(changeWords('cancelled')).toBeNull();
  expect(changeWords('unknown')).toBe('lumenRows.change.unknown');
  expect(changeWords('offline')).toBe('lumenRows.code.offline');
  expect(changeWords('invalid_request')).toBe('lumenRows.change.failed');
});
