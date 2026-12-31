import { accountWeb, LEFT_MS } from '../account-renewal.ts';
import { LIMIT_MS, readAccountAt, Refused } from '../account-web.ts';
import { account } from '../active-account.ts';
import type { AppWindow } from '../app-window.ts';
import { sameOnline } from '../chosen-place.ts';
import {
  type Identity,
  sameIdentity,
  signInLastsMs,
  tokenOf,
} from '../identity.ts';
import { readLibraries, wordOf } from '../libraries/list.ts';
import { isQuiet, onChange } from '../offline/gate.ts';
import { isLocked, lockTurn, onLockNews } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import { watchSignIn } from '../sign-in-watch.ts';
import { inMode, PLACE_APPS } from './apps/list.ts';
import { askWebsite, NotSent, NoWord, Said } from './ask.ts';
import type { CopyKey } from './copy-key.ts';
import { COPY_LASTS_MS, type LastCopy } from './last-copy.ts';
import {
  Online,
  type OnlineOptions,
  type Who,
  type Workspace,
} from './online.ts';
import { placesTable } from './table.ts';
import { type PlacesInWindow, placeTurns } from './window.ts';

const WORKSPACES = '/api/v1/workspaces?limit=50';
/** Who has just joined one sees it after this long. */
const FRESH_MS = 5 * 60_000;
/** Until then the older list still does, while the new one is on its way. */
const STALE_MS = 60 * 60_000;
/** A question has to arrive with it, also if the clock here is a bit slow. */
const LASTS_MS = LIMIT_MS + 20_000;
/** An older list that could not be read again is good for this much longer. */
const LOOK_AGAIN_MS = 30_000;
/** What one renewal has brought counts for all questions for this long. */
const RENEW_AGAIN_MS = 30_000;
/** A sign-in that is still changing after this long is none. */
const SETTLED_MS = 5_000;

export type PlacesPart = PlacesInWindow & {
  online: Online;
  table: OwnTable;
  /** The page of this app shows a workspace, and not this Mac. */
  shows(app: string): boolean;
  close(): void;
};
type Renewal = {
  person: string;
  at: number;
  /** It was asked with the cookies, so it may bring the next sign-in. */
  renews: boolean;
  done: Promise<void>;
};
type Watched = Pick<AppWindow, 'openAt'> & {
  window: Pick<
    AppWindow['window'],
    'isDestroyed' | 'isMinimized' | 'isVisible'
  >;
};

/**
 * Who is signed in now. A renewal takes the cookie away for a moment, and for
 * that long nobody is. `settled` waits until it is certain again.
 */
function followSignIn(
  /** `next` is null if it is certain that nobody is, and else undefined. */
  changed: (isSame: boolean, next: Identity | null | undefined) => void
) {
  let now: Identity | null = null;
  let isSure = false;
  let sure = Promise.withResolvers<void>();
  const watch = watchSignIn({
    read: () => account.read(),
    onChanging() {
      if (isSure) sure = Promise.withResolvers<void>();
      isSure = false;
    },
    onSettled(next) {
      const isSame = sameIdentity(next, now);
      now = next ?? null;
      isSure = true;
      sure.resolve();
      changed(isSame, next);
    },
  });
  const end = account.follow(watch);
  watch.retry();
  return {
    end,
    get person(): string | null {
      return isSure ? (now?.person ?? null) : null;
    },
    async settled(): Promise<void> {
      if (isSure) return;
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SETTLED_MS);
      });
      await Promise.race([sure.promise, late]);
      clearTimeout(timer);
    },
  };
}

/** The workspaces of whoever is signed in with the account that is active. */
export function startPlaces(
  {
    maySave,
    now,
    timed,
    copy,
  }: Pick<OnlineOptions, 'maySave'> & {
    /** Without it, nothing of a workspace outlives a restart. */
    copy?: LastCopy | undefined;
    timed?: OnlineOptions['timed'] | undefined;
    now(): { window: Watched | null; pages: OwnPages | null | undefined };
  },
  apps = inMode(PLACE_APPS)
): PlacesPart {
  const opens = (app: string) => apps.some((one) => one.app === app);
  const turns = placeTurns({
    opens,
    pages: () => now().pages ?? null,
    changed: () => online.changed(),
  });
  /** The website itself, and not our page, in the workspace that is chosen. */
  const openWebsite = (app: string): boolean => {
    const address =
      turns.word === null ? null : sameOnline(app, turns.word, opens(app));
    const { window } = now();
    if (!address || !window) return false;
    window.openAt(address, true);
    return true;
  };
  const isWatched = (): boolean => {
    const window = now().window?.window;
    return (
      !!window &&
      !window.isDestroyed() &&
      window.isVisible() &&
      !window.isMinimized()
    );
  };
  let known: {
    person: string;
    at: number;
    all: readonly Workspace[];
    /** It comes from the copy, and the website hasn't said it since. */
    isCopy?: boolean;
  } | null = null;
  /** The copy that belongs to whoever is here, once for each time unlocked. */
  let copied: {
    person: string;
    left: AbortSignal;
    turn: number;
    key: CopyKey;
    done: Promise<void>;
  } | null = null;
  /** From then on, no answer that is still on its way writes anything. */
  let isClosed = false;
  const isStillCopied = (one: typeof copied): boolean =>
    !!one &&
    one === copied &&
    !isLocked() &&
    one.turn === lockTurn() &&
    !one.left.aborted &&
    signedIn.person === one.person;
  const restored = ({ person, left }: Who): Promise<void> => {
    if (!copy || isClosed || isLocked()) return Promise.resolve();
    if (
      copied?.person === person &&
      copied.left === left &&
      copied.turn === lockTurn()
    )
      return copied.done;
    const key = account.copyKey();
    const mine = {
      ...{ person, left, turn: lockTurn(), key },
      done: Promise.resolve(),
    };
    copied = mine;
    mine.done = (async () => {
      const found = await copy.open(key, person);
      if (!found || !isStillCopied(mine)) return;
      // The website may have named them already, and then that counts.
      if (known?.person !== person)
        known = { person, at: found.at, all: found.workspaces, isCopy: true };
      const { all } = known;
      const isLess = found.workspaces.some(
        ({ id }) => !all.some((one) => one.id === id)
      );
      online.fill({ person, left }, found.reads);
      online.keepOnly(person, all);
      // The file may still hold one that the website no longer names.
      if (isLess) keepCopy(person, true);
    })();
    return mine.done;
  };
  const keepCopy = (person: string, isLess: boolean): void => {
    const mine = copied;
    if (!copy || !mine || mine.person !== person) return;
    // What may not stay doesn't wait for the next writing.
    if (isLess)
      copy
        .drop()
        .catch(() => console.error('[places] Some reads are still there'));
    if (isClosed) return;
    copy.keep(mine.key, person, () => {
      if (!isStillCopied(mine) || known?.person !== person) return null;
      const { at, all: workspaces } = known;
      return { at, workspaces, reads: online.copied(person) };
    });
  };
  const forgetCopy = (): void => {
    if (!copy) return;
    const key = copied?.left.aborted === false ? copied.key : null;
    copied = null;
    copy
      .forget(key ?? account.copyKey())
      .catch(() => console.error('[places] The last reads are still there'));
  };
  /** The website has said that this sign-in is over. */
  const refused = (person: string): void => {
    if (!copy || signedIn.person !== person) return;
    forgetCopy();
    known = null;
    online.clearReads(person);
  };
  /** The website has refused this sign-in. Only a click asks with it again. */
  let isRefused = false;
  let renewal: Renewal | null = null;
  /** The list that is on its way. Whoever needs it now waits for the same one. */
  let asking: {
    person: string;
    left: AbortSignal;
    renews: boolean;
    all: Promise<readonly Workspace[]>;
  } | null = null;
  /** No one looks for another list before this. */
  let lookAt = 0;
  const forget = () => {
    known = null;
    renewal = null;
    asking = null;
    isRefused = false;
    lookAt = 0;
  };
  const signedIn = followSignIn((isSame, next) => {
    // Another account has a store of its own, and the one before keeps its copy.
    const isHere = copied !== null && !copied.left.aborted;
    const isAnother = isHere && next && next.person !== copied?.person;
    if (next === null || isAnother) forgetCopy();
    if (!isSame) {
      forget();
      online.forgetReads();
    }
    online.changed();
  });
  const webFor = accountWeb(account, isQuiet);

  const canRenew = () => !isRefused && isWatched();
  const read = async (
    who: Who,
    mayRenew: boolean
  ): Promise<readonly Workspace[]> => {
    if (isQuiet()) throw new NotSent('offline');
    const isStill = () => !isQuiet() && !who.left.aborted;
    if (!mayRenew && signInLastsMs(await account.store().read()) <= LEFT_MS)
      throw new NotSent('sign-in');
    let found: ReturnType<typeof readLibraries>;
    try {
      const web = webFor(who.person, isStill, mayRenew);
      // Without a signal: the answer may bring the next sign-in of this account.
      // What only reads is ended by `accountWeb` itself.
      found = readLibraries(await readAccountAt(web, WORKSPACES));
    } catch (error) {
      if (!(error instanceof Refused) || error.status >= 500)
        throw new NoWord('The website gave no clear answer');
      const isNo = error.status === 401 || error.status === 403;
      if (isNo && signedIn.person === who.person) refused(who.person);
      if (isNo && signedIn.person === who.person) isRefused = true;
      throw new Said(error.status, null);
    }
    // Everybody has one, so none at all is no answer.
    if (!found) throw new NoWord('No workspace in the answer');
    if (signedIn.person === who.person) isRefused = false;
    const all = found.map((library) => ({
      ...{ id: library.id, name: library.name, word: wordOf(library) },
    }));
    await signedIn.settled();
    if (isStill() && signedIn.person === who.person) isNamed(who.person, all);
    return all;
  };
  const isNamed = (person: string, all: readonly Workspace[]) => {
    const before = known?.person === person ? known.all : [];
    const isLess = before.some(({ id }) => !all.some((one) => one.id === id));
    known = { person, at: Date.now(), all };
    online.keepOnly(person, all);
    keepCopy(person, isLess);
  };
  const load = (who: Who): Promise<readonly Workspace[]> => {
    const { person, left } = who;
    const renews = canRenew();
    const isSame = asking?.person === person && asking.left === left;
    // One that began while nobody looked brings no new sign-in.
    if (asking && isSame && (asking.renews || !renews)) return asking.all;
    const began = performance.now();
    const all = read(who, renews);
    const mine = { person, left, renews, all };
    asking = mine;
    const end = () => {
      if (asking === mine) asking = null;
    };
    all.then(() => {
      end();
      timed?.('workspaces', 0, performance.now() - began);
    }, end);
    return all;
  };
  const wordsOf = (all: readonly Workspace[]) =>
    JSON.stringify(all.map(({ id, name, word }) => [id, name, word]));
  /** Nobody waits for it. The pages only hear of it if it is another list. */
  const lookAgain = (who: Who, before: readonly Workspace[]): void => {
    if (asking || Date.now() < lookAt) return;
    lookAt = Date.now() + LOOK_AGAIN_MS;
    load(who).then(
      (all) => {
        if (signedIn.person === who.person && wordsOf(all) !== wordsOf(before))
          online.changed();
      },
      (error) => {
        // Without an answer the older list stays until it is too old. After a
        // no it goes, and the next question asks again and waits.
        if (!(error instanceof Said)) return;
        if (signedIn.person === who.person) known = null;
        online.changed();
      }
    );
  };
  /** To ask with the cookies renews them. All questions wait for the same one. */
  const renew = (who: Who): Promise<void> => {
    const { person } = who;
    const renews = canRenew();
    const isFresh =
      renewal?.person === person &&
      (renewal.renews || !renews) &&
      Date.now() - renewal.at < RENEW_AGAIN_MS;
    if (isFresh && renewal) return renewal.done;
    const done = load(who).then(() => {});
    renewal = { person, at: Date.now(), renews, done };
    return done;
  };

  const online = new Online({
    ...{ apps, send: askWebsite, isOffline: isQuiet, maySave },
    ...(timed && { timed }),
    here: () => turns.word,
    settled: () => signedIn.settled(),
    ...(copy && { restored, kept: keepCopy }),
    refused,
    again() {
      isRefused = false;
      renewal = null;
    },
    who() {
      const { person } = signedIn;
      if (person === null) return null;
      // All of it from one store, at one time.
      const { fetch, left, read } = account.store();
      const token = async () => tokenOf(await read(), person, LASTS_MS);
      const who: Who = {
        ...{ person, left },
        async signIn() {
          const own = await token();
          if (own !== null) return { token: own, fetch };
          await renew(who);
          await signedIn.settled();
          const next = await token();
          return next === null ? null : { token: next, fetch };
        },
      };
      return who;
    },
    known: (person) =>
      known?.person === person && Date.now() - known.at < COPY_LASTS_MS
        ? known.all
        : [],
    async workspaces(who) {
      await restored(who);
      if (known?.person !== who.person) return load(who);
      const { at, all, isCopy = false } = known;
      const age = Date.now() - at;
      // With a copy, what was open for long is shown as after a restart.
      const most = copy ? COPY_LASTS_MS : STALE_MS;
      if (age >= most || age < 0) return load(who);
      // What comes from the copy is asked for at once, but nobody waits.
      if (isCopy || age >= FRESH_MS) lookAgain(who, all);
      return all;
    },
  });

  const end = onChange(() => online.changed());
  const stopLock = onLockNews(() => {
    if (!isLocked()) return;
    copy?.pause();
    copied = null;
    online.forgetReads();
  });
  if (copy)
    void copy
      .tidy(account.copyKey())
      .catch(() => console.warn('[places] Old reads were not looked at'));
  return {
    ...{ online, opens, at: (word) => turns.at(word) },
    turned: (then) => turns.turned(then),
    shows: (app) => turns.word !== null && opens(app),
    table: placesTable(online, apps, openWebsite),
    close() {
      isClosed = true;
      stopLock();
      copy?.pause();
      online.forgetReads();
      signedIn.end();
      end();
    },
  };
}
