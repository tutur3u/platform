import type { BaseWindow, View } from 'electron';
import { profileWords } from '../../shared/profile/words.ts';
import type { AccountPage } from '../../shared/settings.ts';
import type { Member } from '../bar-view.ts';
import { APP_ORIGIN } from '../config.ts';
import type { Identity } from '../identity.ts';
import { appLanguage, onLanguage } from '../language.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { UnreadSource } from '../notifications/unread-source.ts';
import { isWaiting } from '../offline/under-way.ts';
import {
  Account,
  type MayAsk,
  NOTHING,
  type Person,
  type Profile,
} from './account.ts';
import type { Choice } from './menu-page.ts';
import {
  type MenuNow,
  openProfileMenu,
  type ProfileMenu,
  type Row,
} from './menu-view.ts';
import { readPicture } from './picture.ts';
import { readerOf } from './website.ts';

/** Pages of the website. Signing out happens there, after its own question. */
export const PROFILE_PAGES = {
  // The personal list is the one for the whole account, as the number is.
  notifications: `${APP_ORIGIN}/personal/notifications`,
  publicProfile: `${APP_ORIGIN}/personal?settingsDialog=open&settingsTab=public_profile`,
  accounts: `${APP_ORIGIN}/personal?settingsDialog=open&settingsTab=accounts`,
  // What it includes, until when, and the way to change or pay it.
  plan: `${APP_ORIGIN}/personal/billing`,
  signOut: `${APP_ORIGIN}/logout`,
} satisfies Record<AccountPage | 'notifications', string>;

/** Whoever is signed in: the row at the foot of the bar, and its menu. */
export type ProfilePart = {
  /** The sign-in is changing; nothing about it is certain. */
  unsure(): void;
  /** Null: nobody is signed in. Undefined: somebody is, and nobody knows who. */
  belongsTo(next: Identity | null | undefined): void;
  /** The person has chosen this Mac, or with false their account. */
  chosen(here: boolean): void;
  /** A press on the row, which lies here in the view of the bar. */
  open(at: Row, byKey?: boolean): void;
  /** The one way to sign out here: first the question about unsent text. */
  signOut(): void;
  /** Its menu is open, or its page is still on the way. */
  isOpen(): boolean;
  menuView(): View | null;
};

/** What this Mac keeps of whoever is signed in. It never holds a sign-in. */
export type ProfileStore = {
  /** What the website said the last time, or null. */
  known(person: string): Person | null;
  /** Surely nothing is kept, and it wasn't asked for since the start. */
  isMissing(person: string): boolean;
  /** Asked for now, so not again before the next start. */
  wasAsked(person: string): void;
  knows(person: string, profile: Person): void;
  /** Null: nobody is signed in. Whatever is kept of anybody else goes. */
  belongsTo?(person: string | null): void;
  /** Also once the first look is over. The result ends it. */
  onChange(run: () => void): () => void;
};

export function createProfile(host: {
  window: BaseWindow;
  stage: View;
  /** The view of the bar. */
  bar: View;
  /** Null in an app without pages of its own. */
  openNews: (() => void) | null;
  /** Null in the same app, which has only the page of the website. */
  openNotifications: (() => void) | null;
  /** Null in the same app. */
  openSettings: (() => void) | null;
  /** The page of the person in Settings. Null in the same app. */
  openAccount: (() => void) | null;
  /**
   * Null: nobody is signed in, so no row. With an empty name the row is there
   * already and waits for one, so nothing moves when it comes.
   */
  show(row: Member | null): void;
  openWeb(url: string): void;
  /** Without it, a name lasts until the app ends. */
  store?: ProfileStore | undefined;
  /** The one count of unread notifications. Without it, the row has none. */
  unread?: UnreadSource | undefined;
  /** False: something isn’t sent yet, and the person stays for it. */
  maySignOut?(): true | Promise<boolean>;
  /** What the menu marks. */
  now(): MenuNow;
  /** The person wants nothing to leave this Mac now. */
  isOffline(): boolean;
  /** Turns that on, or off again. Without it, the menu doesn't offer it. */
  turnOffline?: (() => void) | undefined;
  /** Gives the keyboard back to what is in front. */
  focus(): void;
  /** Gives it back to the sidebar, which is still on the row. */
  focusRow(): void;
  /** The menu has gone, for whatever reason. */
  closed?(): void;
}): ProfilePart {
  const { window, stage } = host;
  let menu: ProfileMenu | null = null;
  const close = () => menu?.close();

  let isSignedIn = false;
  let person: string | null = null;
  /** The sign-in is changing, so nobody can say whose name belongs there. */
  let isUnsure = false;
  /** Counts the changes of the sign-in, also those that end as they began. */
  let changes = 0;
  /** The menu says who it is, so it goes as soon as that is not certain. */
  let isNamed = false;
  /** Null until the window says so. Then nothing is asked. */
  let isHere: boolean | null = null;
  /** Until the website has answered, what it said the last time will do. */
  const who = (): Person | null => {
    const { profile, isWhole } = account;
    if (!person || isUnsure || isWhole || isLocked()) return profile;
    const known = host.store?.known(person);
    if (!known) return profile;
    return {
      name: profile?.name || known.name,
      email: profile?.name ? profile.email : known.email,
      picture: profile?.picture || known.picture,
    };
  };
  /** The number is counted elsewhere, for the page of Notifications too. */
  const unread = () =>
    person && !isUnsure ? (host.unread?.unreadOf(person) ?? null) : null;
  const shown = (): Profile | null => {
    const now = who();
    return now && { ...now, unread: unread() };
  };
  /** Also without a name, the number is the same as in the row. */
  const inMenu = (): Profile => shown() ?? { ...NOTHING, unread: unread() };
  /**
   * With this Mac chosen, nobody asks again who the person is, with one
   * exception: nothing is kept of them yet. Then the account is asked once.
   */
  const mayAsk = (): MayAsk => {
    if (isHere === false) return 'always';
    const isDue =
      isHere && person && !host.isOffline() && host.store?.isMissing(person);
    return isDue ? 'once' : 'nothing';
  };
  const show = () => {
    if (window.isDestroyed()) return;
    const { isKnown } = account;
    if (person && account.profile && account.isWhole)
      host.store?.knows(person, account.profile);
    const profile = shown();
    const picture = profile?.picture ?? '';
    let row: Member = { name: profile?.name ?? '', picture, unread: unread() };
    // Where nobody asks, there is no name to wait for.
    if (!row.name && (profile || !isKnown || isHere !== false))
      row = {
        ...row,
        name: profileWords(appLanguage()).account,
        nameless: true,
      };
    host.show(isSignedIn ? row : null);
    if (isNamed && !profile) return close();
    isNamed = Boolean(profile?.name);
    menu?.update(inMenu());
  };
  const account = new Account({
    read: readerOf(host.isOffline),
    picture: async (address, stop) =>
      host.isOffline() ? null : readPicture(address, stop),
    changed: show,
    mayAsk,
    asks: (who) => host.store?.wasAsked(who),
  });
  const stopStore = host.store?.onChange(() => {
    show();
    if (isHere) void account.look();
  });
  const stopUnread = host.unread?.onUnread(show);
  const stopLockNews = onLockNews(() => {
    if (isLocked()) close();
    show();
  });
  // An open menu has the words of before. The next one has the new ones.
  const stopLanguage = onLanguage(() => {
    close();
    show();
  });
  window.on('focus', () => {
    void account.look();
    void host.unread?.refresh('focus');
  });
  // It hangs on the row, which moves.
  window.on('resize', close);
  window.on('closed', () => {
    stopStore?.();
    stopUnread?.();
    stopLockNews();
    stopLanguage();
    account.close();
    menu = null;
  });

  /** The website signs out, after a question of its own. */
  const signOut = () => {
    const before = person;
    const turn = changes;
    const go = () => host.openWeb(PROFILE_PAGES.signOut);
    const may = host.maySignOut?.() ?? true;
    if (may === true) return go();
    // A yes is one for this sign-in only, and only while it is known.
    const isSame = () =>
      before !== null && person === before && turn === changes;
    void may.then(
      (isYes) => {
        if (isYes && isSame() && !window.isDestroyed()) go();
      },
      // No answer is no yes.
      () => {}
    );
  };
  const choose = (choice: Choice) => {
    switch (choice) {
      case 'profile':
        if (host.openAccount) return host.openAccount();
        return host.openWeb(PROFILE_PAGES.publicProfile);
      case 'news':
        return host.openNews?.();
      case 'settings':
        return host.openSettings?.();
      case 'offline':
        return host.turnOffline?.();
      case 'notifications':
        if (host.openNotifications) return host.openNotifications();
        return host.openWeb(PROFILE_PAGES.notifications);
      case 'accounts':
      case 'plan':
        return host.openWeb(PROFILE_PAGES[choice]);
      case 'signOut':
        return signOut();
    }
  };
  return {
    unsure() {
      isUnsure = true;
      changes += 1;
      account.unsure();
    },
    belongsTo(next) {
      const before = person;
      person = next?.person ?? null;
      isUnsure = false;
      // Undefined: somebody is signed in, and it may be the one who is kept.
      if (next !== undefined) host.store?.belongsTo?.(person);
      // Renewing the sign-in of the same person changes nothing in the menu.
      if (!person || person !== before) close();
      isSignedIn = next !== null;
      account.belongsTo(person);
      show();
    },
    chosen(here) {
      if (here === isHere) return;
      isHere = here;
      if (!account.profile) show();
      void account.look();
    },
    open(at, openedByKey = false) {
      if (menu) return close();
      if (!isSignedIn || isLocked()) return;
      void account.look(true);
      void host.unread?.refresh('click');
      isNamed = Boolean(shown()?.name);
      const bar = host.bar.getBounds();
      menu = openProfileMenu({
        ...{ stage, choose, language: appLanguage() },
        profile: inMenu(),
        now: host.now,
        size: window.getContentBounds(),
        row: { ...at, x: bar.x + at.x, y: bar.y + at.y },
        beside: bar.x + bar.width,
        has: {
          news: host.openNews !== null,
          settings: !!host.openSettings,
          offline: !!host.turnOffline && (isWaiting() ? 'waits' : true),
        },
        closed(byHand, byKey) {
          menu = null;
          host.closed?.();
          if (!byHand || window.isDestroyed()) return;
          // Whoever came and went with the keyboard goes on from the row.
          if (openedByKey && byKey) host.focusRow();
          else host.focus();
        },
      });
    },
    signOut,
    isOpen: () => menu !== null,
    menuView: () => menu?.view ?? null,
  };
}
