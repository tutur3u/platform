import { type BaseWindow, nativeTheme, type View } from 'electron';
import { profileWords } from '../../shared/profile/words.ts';
import type { Mode } from '../../shared/theme/look.ts';
import type { Member } from '../bar-view.ts';
import { APP_ORIGIN } from '../config.ts';
import type { Identity } from '../identity.ts';
import { appLanguage, onLanguage } from '../language.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import { Account, NOTHING } from './account.ts';
import { type Choice, modeIn } from './menu-page.ts';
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
};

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
  /** Its menu is open, or its page is still on the way. */
  isOpen(): boolean;
  menuView(): View | null;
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
  /**
   * Null: nobody is signed in, so no row. With an empty name the row is there
   * already and waits for one, so nothing moves when it comes.
   */
  show(row: Member | null): void;
  openWeb(url: string): void;
  /** False: something isn’t sent yet, and the person stays for it. */
  maySignOut?(): true | Promise<boolean>;
  /** What the menu marks besides the theme. */
  now(): Omit<MenuNow, 'mode'>;
  /** Opens the list of the libraries here in the window. */
  openLibraries(at: { x: number; y: number }): void;
  /** Folds the sidebar to its icons, or opens it. */
  fold(isFolded: boolean): void;
  /** The whole app is light, dark, or as the system says. */
  setMode(mode: Mode): void;
  /** The person wants nothing to leave this Mac now. */
  isOffline(): boolean;
  /** Gives the keyboard back to what is in front. */
  focus(): void;
  /** Gives it back to the sidebar, which is still on the row. */
  focusRow(): void;
}): ProfilePart {
  const { window, stage } = host;
  let menu: ProfileMenu | null = null;
  const close = () => menu?.close();

  let isSignedIn = false;
  let person: string | null = null;
  /** Counts the changes of the sign-in, also those that end as they began. */
  let changes = 0;
  /** The menu says who it is, so it goes as soon as that is not certain. */
  let isNamed = false;
  /** Until the window says otherwise, nothing is asked. */
  let isHere = true;
  const show = () => {
    if (window.isDestroyed()) return;
    const { profile, isKnown } = account;
    const unread = profile?.unread ?? null;
    const picture = profile?.picture ?? '';
    let row: Member = { name: profile?.name ?? '', picture, unread };
    // Where nobody asks, there is no name to wait for.
    if (!row.name && (profile || !isKnown || isHere))
      row = {
        ...row,
        name: profileWords(appLanguage()).account,
        nameless: true,
      };
    host.show(isSignedIn ? row : null);
    if (isNamed && !profile) return close();
    isNamed = Boolean(profile?.name);
    menu?.update(profile ?? NOTHING);
  };
  const account = new Account({
    read: readerOf(host.isOffline),
    picture: async (address, stop) =>
      host.isOffline() ? null : readPicture(address, stop),
    changed: show,
    mayAsk: () => !isHere,
  });
  const stopLockNews = onLockNews(() => {
    if (isLocked()) close();
  });
  // An open menu has the words of before. The next one has the new ones.
  const stopLanguage = onLanguage(() => {
    close();
    show();
  });
  window.on('focus', () => void account.look());
  // It hangs on the row, which moves.
  window.on('resize', close);
  window.on('closed', () => {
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
  const choose = (choice: Choice, at: { x: number; y: number }) => {
    const mode = modeIn(choice);
    if (mode) return host.setMode(mode);
    switch (choice) {
      case 'workspace':
        return host.openLibraries(at);
      case 'news':
        return host.openNews?.();
      case 'settings':
        return host.openSettings?.();
      case 'sidebar-open':
      case 'sidebar-folded':
        return host.fold(choice === 'sidebar-folded');
      case 'notifications':
        if (host.openNotifications) return host.openNotifications();
        return host.openWeb(PROFILE_PAGES.notifications);
      case 'publicProfile':
      case 'accounts':
      case 'plan':
        return host.openWeb(PROFILE_PAGES[choice]);
      case 'signOut':
        return signOut();
    }
  };
  return {
    unsure() {
      changes += 1;
      account.unsure();
    },
    belongsTo(next) {
      const before = person;
      person = next?.person ?? null;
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
      isNamed = Boolean(account.profile?.name);
      const bar = host.bar.getBounds();
      menu = openProfileMenu({
        ...{ stage, choose, language: appLanguage() },
        profile: account.profile ?? NOTHING,
        // The look of the app has set it, and is the only one that does.
        now: () => ({ ...host.now(), mode: nativeTheme.themeSource }),
        size: window.getContentBounds(),
        row: { ...at, x: bar.x + at.x, y: bar.y + at.y },
        has: { news: host.openNews !== null, settings: !!host.openSettings },
        closed(byHand, byKey) {
          menu = null;
          if (!byHand || window.isDestroyed()) return;
          // Whoever came and went with the keyboard goes on from the row.
          if (openedByKey && byKey) host.focusRow();
          else host.focus();
        },
      });
    },
    isOpen: () => menu !== null,
    menuView: () => menu?.view ?? null,
  };
}
