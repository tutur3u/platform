import { accountWeb } from '../account-renewal.ts';
import { accountTurns } from '../account-turns.ts';
import { barAddress } from '../app-bar.ts';
import type { AppWindow } from '../app-window.ts';
import { account } from '../active-account.ts';
import { identityOf } from '../identity.ts';
import { HOME_FOR_ALL } from '../../shared/labs.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { LabsFile } from '../labs/labs-file.ts';
import type { Libraries } from '../libraries/libraries.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import { watchSignIn } from '../sign-in-watch.ts';
import { homeSource } from './account.ts';
import { homeAddress } from './address.ts';
import { HereHome, type Planner } from './here.ts';
import {
  askHere,
  HERE_CLICKS,
  HERE_NAMES,
  type HereWindow,
  PlaceOfPage,
} from './here-table.ts';
import { Home, type Target } from './home.ts';
import type { LayoutScope } from './layout.ts';
import { homeTable } from './table.ts';

/** What the window has to know of Home. */
export type HomeInWindow = {
  /** It is there for this Mac and for the account. Else each has an older one. */
  isOn(): boolean;
  /** The word of the workspace that is open, and whether Home can be seen. */
  at(word: string | null, isSeen: boolean): void;
};
export type HomePart = HomeInWindow & {
  table: OwnTable;
  layoutScope(): LayoutScope | null;
  /** The switches in Labs may stand in another way now. */
  turned(): void;
};

/**
 * Home of this Mac and of the account: one page, and what it shows comes from
 * the place that is chosen. While its switch in Labs is off, there is none: it
 * follows no sign-in, asks the account nothing and answers nothing. Dev has no
 * switch.
 */
export function startHome(
  labs: Pick<LabsFile, 'isOn'>,
  openLibraries: () => Libraries,
  now: () => {
    window: AppWindow | null;
    pages: OwnPages | null | undefined;
    planner?: Planner | null | undefined;
  },
  isForAll = HOME_FOR_ALL
): HomePart {
  const isOn = () => isForAll || labs.isOn('home');
  const here = new HereHome(() => now().planner ?? null);
  const places = new PlaceOfPage();
  const isHere = () => now().window?.apps.isHere() === true;
  /** Null until there is a window. The first place it says is no change. */
  let wasHere: boolean | null = now().window?.apps.isHere() ?? null;
  let part: { home: Home; follow(): void; stop(): void } | null = null;
  let word = 'personal';
  let wasSeen = false;
  /** The account was chosen since Home was last seen, whoever noticed it first. */
  let hasTurned = false;
  /** The page forgets with the app, so nothing of it stays in its memory. */
  const forget = () => now().pages?.loadAnew('home');
  /** Another place. Its page starts anew, and the one before it knows nothing more. */
  const turnPlace = () => {
    const next = now().window?.apps.isHere() ?? wasHere;
    if (next === wasHere) return;
    const isFirst = wasHere === null;
    wasHere = next;
    if (isFirst) return;
    hasTurned = !next;
    places.turned();
    here.renew();
    // Nothing of the account stays in memory while this Mac is chosen.
    if (next) part?.home.forget();
    const { pages } = now();
    // What stands there goes at once, before anything is loaded.
    if (pages?.item === 'home') pages.changed('changing');
    forget();
  };

  function start(): typeof part {
    const read = () => account.read();
    const isOffline = () => now().window?.apps.isOffline() ?? false;
    const inTurn = accountTurns(
      { person: async () => identityOf(await read()), isOffline },
      { most: 30, within: 60_000 },
      'independent-reads'
    );
    const libraries = openLibraries();
    let isOver = false;
    const home = new Home({
      source: homeSource(accountWeb(account, isOffline), inTurn),
      changed(scopeChanged) {
        // First, or a page of the account could stand there after the change.
        turnPlace();
        const { pages } = now();
        // This Mac shows nothing of it, and a task may be half typed there.
        if (pages?.item !== 'home' || isHere()) return;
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
        turnPlace();
        if (!isHere()) forget();
      },
      onSettled(next) {
        // It can't be stopped, so it may still come after the end.
        if (isOver) return;
        home.belongsTo(next?.person ?? null);
        follow();
        turnPlace();
        // Home of this Mac says whether somebody is signed in.
        const { pages } = now();
        if (isHere() && pages?.item === 'home') pages.changed();
      },
    });
    const ends = [
      libraries.onChange(follow),
      onLockNews(() => {
        // Home of this Mac only clears its screen. A task that is being typed
        // there is needed again, as on the other screens of this Mac.
        if (isLocked() && !isHere()) forget();
      }),
      account.follow(signIn),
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

  /** The chat in the app, never the website's Home. False without one. */
  const chat = () => {
    const { pages, window } = now();
    if (!window || pages?.has('chat') !== true) return false;
    window.openApp('lumen');
    return true;
  };
  function open(target: Target | 'website'): boolean {
    if (target !== 'website' && target.what === 'see' && target.see === 'mira')
      return chat();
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
  const habits = () => {
    const apps = now().window?.apps;
    if (!apps?.own().includes('habits')) return false;
    apps.showHere('habits');
    return true;
  };
  const accountHome = homeTable(() => part?.home ?? null, open, habits);
  const window: HereWindow = {
    isSignedIn: () => now().window?.apps.isSignedIn() === true,
    hasChat: () => now().pages?.has('chat') === true,
    show: (app, id) => now().window?.apps.showHere(app, id),
    chat: () => void chat(),
    signIn: () => now().window?.openApp('user'),
    habits,
    website() {
      // Signed out, the way there is to sign in.
      if (window.isSignedIn()) return open('website');
      window.signIn();
      return true;
    },
  };
  const failed: OwnAnswer = { ok: false, why: 'failed' };
  return {
    ...{ isOn, turned },
    layoutScope() {
      if (!isOn()) return null;
      if (isHere())
        return {
          ...{ person: '', workspace: '', session: here.session },
          isHere: true,
        };
      return part?.home.layoutScope ?? null;
    },
    table: {
      // Both have a search, and each finds only what is its own.
      names: [...new Set([...accountHome.names, ...HERE_NAMES])],
      afterClick: [...(accountHome.afterClick ?? []), ...HERE_CLICKS],
      run(name, value, isCurrent, page) {
        if (!isOn()) return failed;
        turnPlace();
        // Until the place is known, nobody can say whose answer it would be.
        if (wasHere === null || !places.isRight(page)) return failed;
        if (!isHere()) {
          // An account has none of the others, and must never seem to have saved one.
          if (!accountHome.names.includes(name)) return failed;
          const answer = accountHome.run(name, value, isCurrent, page);
          if (!(answer instanceof Promise)) return answer;
          return answer.then((late) =>
            places.isRight(page) && !isHere() ? late : failed
          );
        }
        return askHere(here, window, name, value, isCurrent).then((late) =>
          places.isRight(page) && isHere() ? late : failed
        );
      },
    },
    at(next, isSeen) {
      turnPlace();
      const isOther = (next ?? 'personal') !== word;
      word = next ?? 'personal';
      const isBack = isSeen && !wasSeen;
      wasSeen = isSeen;
      if (isBack && wasHere) now().pages?.changed();
      // Home may stay in front while the place changes, as with Offline mode.
      const isNew = isBack || (isSeen && hasTurned);
      if (isSeen) hasTurned = false;
      if (isSeen && (isNew || isOther)) part?.home.wanted();
      if (isOther) part?.follow();
      // Whoever comes back sees what is new since then.
      if (isNew) void part?.home.look();
    },
  };
}
