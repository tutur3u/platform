import { session } from 'electron';
import { accountWeb } from '../account-renewal.ts';
import { accountTurns } from '../account-turns.ts';
import { barAddress } from '../app-bar.ts';
import type { AppWindow } from '../app-window.ts';
import { SESSION_PARTITION, START_URL } from '../config.ts';
import { identityOf } from '../identity.ts';
import type { LabsFile } from '../labs/labs-file.ts';
import type { Libraries } from '../libraries/libraries.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import { watchSignIn } from '../sign-in-watch.ts';
import { homeSource } from './account.ts';
import { homeAddress } from './address.ts';
import { Home, type Target } from './home.ts';
import { homeTable } from './table.ts';

/** What the window has to know of Home. */
export type HomeInWindow = {
  /** Somebody has turned it on in Labs. */
  isOn(): boolean;
  /** The word of the workspace that is open, and whether Home can be seen. */
  at(word: string | null, isSeen: boolean): void;
};
export type HomePart = HomeInWindow & {
  table: OwnTable;
  layoutScope(): Home['layoutScope'];
  /** The switches in Labs may stand in another way now. */
  turned(): void;
};

/**
 * Home of the account. While its switch in Labs is off, there is none: it
 * follows no sign-in, asks the account nothing and answers nothing.
 */
export function startHome(
  labs: Pick<LabsFile, 'isOn'>,
  openLibraries: () => Libraries,
  now: () => {
    window: AppWindow | null;
    pages: OwnPages | null | undefined;
  }
): HomePart {
  const isOn = () => labs.isOn('home');
  let part: { home: Home; follow(): void; stop(): void } | null = null;
  let word = 'personal';
  let wasSeen = false;
  /** The page forgets with the app, so nothing of it stays in its memory. */
  const forget = () => now().pages?.loadAnew('home');

  function start(): typeof part {
    const web = session.fromPartition(SESSION_PARTITION);
    const { cookies } = web;
    const read = () => cookies.get({ url: START_URL });
    const isOffline = () => now().window?.apps.isOffline() ?? false;
    const inTurn = accountTurns(
      { person: async () => identityOf(await read()), isOffline },
      { most: 30, within: 60_000 },
      'independent-reads'
    );
    const libraries = openLibraries();
    let isOver = false;
    const home = new Home({
      source: homeSource(accountWeb(web, isOffline), inTurn),
      changed(scopeChanged) {
        const { pages } = now();
        if (pages?.item === 'home')
          pages.changed(scopeChanged ? 'account' : undefined);
      },
      // With this Mac chosen, or no window, the account hears nothing.
      mayAsk: () => !isOffline() && now().window?.apps.isHere() === false,
      isSeen: () => wasSeen,
      name: () => '',
      unread: () => null,
    });
    /** Null until it is certain that this workspace is one of theirs. */
    const follow = () => {
      const library = libraries.at(word);
      home.opens(library && libraries.hold(library)());
    };
    const signIn = watchSignIn({
      read,
      onChanging() {
        home.unsure();
        forget();
      },
      onSettled(next) {
        // It can't be stopped, so it may still come after the end.
        if (isOver) return;
        home.belongsTo(next?.person ?? null);
        follow();
      },
    });
    const changed = (_event: unknown, cookie: Electron.Cookie) =>
      signIn.changed(cookie);
    cookies.on('changed', changed);
    const ends = [
      libraries.onChange(follow),
      onLockNews(() => {
        if (isLocked()) forget();
      }),
      () => cookies.removeListener('changed', changed),
      () => home.close(),
    ];
    return {
      ...{ home, follow },
      stop() {
        isOver = true;
        for (const end of ends) end();
      },
    };
  }

  function open(target: Target | 'website'): boolean {
    const address =
      target === 'website' ? barAddress('platform', word) : homeAddress(target);
    const { window } = now();
    if (!address || !window) return false;
    // One row means exactly that. An app opens as the person has left it.
    const isRow =
      target !== 'website' &&
      (target.what === 'event' || target.what === 'task');
    window.openAt(address, isRow);
    return true;
  }

  const turned = () => {
    if (isOn() === (part !== null)) return;
    if (!part) {
      part = start();
      return;
    }
    part.stop();
    part = null;
    forget();
  };
  turned();
  return {
    ...{ isOn, turned },
    layoutScope: () => part?.home.layoutScope ?? null,
    table: homeTable(
      () => part?.home ?? null,
      open,
      () => {
        const apps = now().window?.apps;
        if (!apps?.own().includes('habits')) return false;
        apps.showHere('habits');
        return true;
      }
    ),
    at(next, isSeen) {
      const isOther = (next ?? 'personal') !== word;
      word = next ?? 'personal';
      const isBack = isSeen && !wasSeen;
      wasSeen = isSeen;
      if (isSeen && (isBack || isOther)) part?.home.wanted();
      if (isOther) part?.follow();
      // Whoever comes back sees what is new since then.
      if (isBack) void part?.home.look();
    },
  };
}
