import fs, { existsSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { BUILT } from '../src/shared/news/built.ts';
import type { Build } from '../src/shared/news/entries.ts';
import { own, ownOfSettings, seen, session } from './fake-electron.ts';
import { startMain } from './main-help.ts';

/** What a build is made with: one change that is worth a large card. */
export const BUILD: Build = {
  version: '1.0.0',
  number: 2,
  at: '2026-12-26T06:00:00Z',
  changes: [
    {
      id: 'large',
      about: 'tools',
      kind: 'new',
      text: { en: 'One', vi: 'Một' },
      headline: { en: 'Large', vi: 'Lớn' },
      pictures: [
        {
          file: '2-large-light-en.webp',
          dark: false,
          language: 'en',
          width: 1380,
          height: 980,
        },
      ],
    },
  ],
};

/** Starts an app that was built with its own pages, and says what opened. */
export async function startWithPages(
  t: TestContext,
  prepare: (folder: string) => void = () => {},
  apps: readonly string[] = ['tools']
) {
  (BUILT as Build[]).splice(0, BUILT.length, BUILD);
  const read = fs.readFileSync;
  const withPages = (...given: Parameters<typeof read>) =>
    `${given[0]}`.endsWith('/pages/apps.json')
      ? JSON.stringify(apps)
      : read(...given);
  t.mock.method(fs, 'readFileSync', withPages);
  syncBuiltinESMExports();
  const website = session.fromPartition;
  session.fromPartition = (name) =>
    name === 'persist:tuturuuu-pages'
      ? own
      : name === ownOfSettings.name
        ? ownOfSettings
        : website(name);
  let file = '';
  await startMain(t, {}, (folder) => {
    file = join(folder, 'news.json');
    prepare(folder);
  });
  await sleep(50);
  const places = () =>
    seen.contents
      .filter(
        ({ destroyed, url }) =>
          !destroyed && url.startsWith('tuturuuu-pages://')
      )
      .map(({ url }) => url.split('#')[1]);
  return {
    /** Where the app's own pages are open. */
    places,
    /** The same without Home, which private versions open under the others. */
    overHome: () => places().filter((place) => place !== '/home'),
    /** The build that was noted last, or null. */
    noted: (): unknown =>
      existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).build : null,
  };
}

/** The same with the page of Tasks, as every build has it. */
export const startWithTasks = (
  t: TestContext,
  prepare: (folder: string) => void
) => startWithPages(t, prepare, ['tasks', 'tools']);
