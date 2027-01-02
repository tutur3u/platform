import fs, { existsSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import type { Mock, TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { LOOK_MS, STANDS_MS } from '../src/main/news/updated.ts';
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

/** Waits for what the app does by itself, however slow this machine is. */
export async function until(isSo: () => boolean): Promise<void> {
  const end = Date.now() + 20_000;
  while (!isSo() && Date.now() < end) await sleep(10);
}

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
  const noticePage = () =>
    seen.contents.find(
      ({ destroyed, preferences }) =>
        !destroyed && preferences.partition === 'update-notice'
    );
  type Notice = { title: string; main: { act: string } };
  /** The words of the notice in the corner, or null without one. */
  const notice = (): Notice | null => {
    const page = noticePage();
    page?.emit('dom-ready');
    page?.ipc.emit('update-notice:height', {}, 90);
    const [state] = page?.last.get('update-notice:state') ?? [];
    return (state as Notice) ?? null;
  };
  /** The time passes that a new version has to stand. */
  const stand = async (): Promise<void> => {
    const { calls } = (setInterval as unknown as Mock<typeof setInterval>).mock;
    for (let past = 0; past < STANDS_MS; past += LOOK_MS) {
      await sleep(5);
      for (const { arguments: given } of [...calls])
        if (given[1] === LOOK_MS) (given[0] as () => void)();
    }
    await sleep(20);
  };
  return {
    /** Where the app's own pages are open. */
    places,
    /** The same without Home, which private versions open under the others. */
    overHome: () => places().filter((place) => place !== '/home'),
    notice,
    stand,
    /**
     * More time passes until the notice is there. The planner may still be
     * opening when the app first asks it, and then the app asks again later.
     */
    async told(): Promise<Notice | null> {
      const end = Date.now() + 20_000;
      do await stand();
      while (!notice() && Date.now() < end);
      return notice();
    },
    /** Somebody presses this in the notice. */
    press: (act: string) => noticePage()?.ipc.emit('update-notice:do', {}, act),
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
