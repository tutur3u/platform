import { expect, test } from 'bun:test';
import Backups from '../src/ui/app/settings/backups';
import Data from '../src/ui/app/settings/data';
import { changeWords } from '../src/ui/app/settings/lumen-change';
import { en, vi } from '../src/ui/app/texts/lumen-rows';
import { lumenPage } from './lumen-rows-page';

const data = {
  project: { id: 'p1', name: 'Bakery' },
  backups: [{ createdAt: Date.UTC(2026, 0, 2), size: 2_500_000 }],
  keeps: [{ what: 'logs', keep: 30 }],
};
const { app, mount, settle } = lumenPage();
const answers = (own: unknown) => (name: string) => ({
  ok: true,
  value:
    name === 'lumenSettings.data'
      ? { value: data }
      : // Settings starts the engine by itself once this page is open.
        name === 'settings.startEngine' || own,
});
const asked = () =>
  app.asked.filter(({ name }) => name !== 'settings.startEngine');
/** Each action, and the page where it stands. */
const ACTIONS = [
  ['addFiles', Data],
  ['export', Data],
  ['exportAll', Data],
  ['backup', Backups],
] as const;

test('opening the page does nothing, and each button sends its name alone', async () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    app.navigator.language = language;
    for (const [action, Page] of ACTIONS) {
      app.answer = answers({ value: null });
      const page = await mount(Page);
      expect(asked()).toEqual([{ name: 'lumenSettings.data', values: {} }]);
      expect(page.html()).toContain(words[`lumenRows.${action}.hint`]);
      await page.press(words[`lumenRows.${action}.do`]);
      expect(asked()[1]).toEqual({ name: `lumenData.${action}`, values: {} });
      expect(page.html()).toContain(words[`lumenRows.${action}.done`]);
      // The list is read again, so a new backup is there.
      expect(asked()[2]?.name).toBe('lumenSettings.data');
      await page.end();
    }
  }
}, 20_000);

test('a no says nothing, and a failure says what became of it', async () => {
  app.navigator.language = 'en';
  for (const [code, words] of [
    ['cancelled', null],
    ['told', null],
    ['disk_full', en['lumenRows.change.disk_full']],
    ['unknown', en['lumenRows.change.unknown']],
    ['backup_unavailable', en['lumenRows.change.failed']],
  ] as const) {
    app.answer = answers({ code });
    const page = await mount(Backups);
    await page.press(en['lumenRows.backup.do']);
    expect(page.has('[role="alert"]')).toBe(words !== null);
    if (words) expect(page.html()).toContain(words);
    expect(page.html()).not.toContain(en['lumenRows.backup.done']);
    await page.end();
  }
}, 20_000);

test('a no to an export says that nothing was saved, and as no problem', async () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    app.navigator.language = language;
    for (const action of ['export', 'exportAll'] as const) {
      app.answer = answers({ code: 'cancelled' });
      const page = await mount(Data);
      await page.press(words[`lumenRows.${action}.do`]);
      expect(page.has('[role="alert"]')).toBe(false);
      expect(page.html()).toContain(words['lumenRows.change.nothingSaved']);
      await page.end();
    }
  }
}, 20_000);

test('an export that nobody knows the end of points to the folder', async () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    app.navigator.language = language;
    for (const action of ['export', 'exportAll'] as const) {
      const page = await mount(Data);
      // As the app says it once it was locked meanwhile, and as the call does.
      for (const answer of [
        { ok: false, why: 'unknown' },
        { ok: true, value: { code: 'unknown' } },
      ]) {
        app.answer = (name) =>
          name.startsWith('lumenData.') ? answer : answers(null)(name);
        await page.press(words[`lumenRows.${action}.do`]);
        expect(page.html()).toContain(words['lumenRows.export.unknown']);
        expect(page.html()).not.toContain(words['lumenRows.change.unknown']);
      }
      await page.end();
    }
  }
}, 30_000);

test('after a failure nothing says that it still works', async () => {
  app.navigator.language = 'en';
  const working = en['lumenRows.working'];
  for (const [action, Page] of ACTIONS)
    for (const code of ['unknown', 'disk_full', 'failed', 'cancelled']) {
      let finish: (answer: unknown) => void = () => {};
      app.answer = (name) =>
        name === `lumenData.${action}`
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : answers(null)(name);
      const page = await mount(Page);
      await page.press(en[`lumenRows.${action}.do`]);
      expect(page.html()).toContain(working);
      finish({ ok: true, value: { code } });
      await settle();
      expect(page.html()).not.toContain(working);
      expect(page.has('[role="alert"]')).toBe(code !== 'cancelled');
      await page.end();
    }
}, 40_000);

test('while an export runs it says so, and another page waits for its end', async () => {
  app.navigator.language = 'en';
  let finish: (answer: unknown) => void = () => {};
  app.answer = (name) =>
    name === 'lumenData.exportAll'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : answers({ value: null })(name);
  const first = await mount(Data);
  await first.press(en['lumenRows.exportAll.do']);
  expect(first.html()).toContain(en['lumenRows.working']);
  const second = await mount(Backups);
  await second.press(en['lumenRows.backup.do']);
  expect(second.html()).toContain(en['lumenRows.change.running']);
  expect(app.steps).not.toContain('lumenData.backup');
  finish({ ok: true, value: { value: null } });
  await settle();
  expect(first.html()).not.toContain(en['lumenRows.working']);
  expect(first.html()).toContain(en['lumenRows.exportAll.done']);
  await second.press(en['lumenRows.backup.do']);
  expect(app.steps).toContain('lumenData.backup');
  expect(second.html()).toContain(en['lumenRows.backup.done']);
  expect(second.html()).not.toContain(en['lumenRows.change.running']);
  await first.end();
  await second.end();
}, 20_000);

test('one at a time, and the button keeps its place', async () => {
  app.navigator.language = 'en';
  let finish: (answer: unknown) => void = () => {};
  app.answer = (name) =>
    name === 'lumenSettings.data'
      ? answers(null)(name)
      : new Promise((resolve) => {
          finish = resolve;
        });
  const page = await mount(Data);
  await page.press(en['lumenRows.export.do']);
  expect(page.has('button[aria-disabled="true"]')).toBe(true);
  expect(page.has('button[disabled]')).toBe(false);
  await page.press(en['lumenRows.exportAll.do']);
  expect(app.steps.filter((step) => step.startsWith('lumenData.'))).toEqual([
    'lumenData.export',
  ]);
  finish({ ok: true, value: { value: null } });
  await settle();
  await page.end();
});

test('each can be done while Lumen isn’t running, but not when it can’t be read', async () => {
  app.navigator.language = 'en';
  for (const [code, isThere] of [
    ['not_running', true],
    ['offline', false],
    ['other_version', false],
  ] as const) {
    app.answer = () => ({ ok: true, value: { code } });
    for (const [action, Page] of ACTIONS) {
      const page = await mount(Page);
      expect(page.html().includes(en[`lumenRows.${action}.hint`])).toBe(
        isThere
      );
      expect(page.html()).not.toContain(en['lumenRows.noBackups']);
      await page.end();
    }
  }
}, 20_000);

test('each page has only its own actions, and says what it is about', async () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    app.navigator.language = language;
    app.answer = answers({ value: null });
    for (const [Page, line] of [
      [Data, 'lumenRows.data.line'],
      [Backups, 'lumenRows.backups.line'],
    ] as const) {
      const page = await mount(Page);
      expect(page.html()).toContain(
        words[line].replace('{project}', data.project.name)
      );
      for (const [action, own] of ACTIONS)
        expect(page.html().includes(words[`lumenRows.${action}.hint`])).toBe(
          own === Page
        );
      await page.end();
    }
  }
}, 20_000);

test('every code that the app gives here has words', () => {
  for (const code of [
    ...['disk_full', 'not_saved', 'wrong_ending', 'too_large'],
    ...['changed', 'timeout', 'unprotected'],
    ...['wrong_ending_tar', 'not_exported'],
  ])
    expect(changeWords(code) as string).toBe(`lumenRows.change.${code}`);
});
