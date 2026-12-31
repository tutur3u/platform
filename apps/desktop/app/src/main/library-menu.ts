import {
  type BaseWindow,
  Menu,
  type MenuItemConstructorOptions,
  type NativeImage,
} from 'electron';
import { LOGO, macIcon, menuIcon } from './libraries/icons.ts';
import type { Library } from './libraries/list.ts';
import { isLocked, whileOpen } from './lock/state.ts';
import type { Strings } from './strings.ts';

/** This Mac, the account as it was left, or one library of the account. */
export type LibraryChoice = 'mac' | 'online' | Library;

/**
 * The person chooses between the libraries of their account and this Mac.
 * Without an account, the way to it stands there. The menu is one of the
 * system: no page draws it, covers it or hears of it. It closes with the lock. A
 * library of the account may have any name, so the headings say which is which.
 *
 * Tasks and Calendar hide their own switcher only while this list has names, and
 * then one row leads to what only the website offers: a new library, invitations,
 * joining one and the search.
 */
export function showLibraries(options: {
  window: BaseWindow;
  text: Strings;
  signedIn: boolean;
  /** This Mac is chosen now. */
  isHere: boolean;
  /** Those of the account. Each comes back at the click, or null. */
  online: {
    library: Library;
    /** An address that holds its picture. Empty: it has the logo. */
    picture: string;
    isCurrent: boolean;
    hold(): Library | null;
  }[];
  /** Nothing may leave this Mac now, so Home can't open. */
  isOffline: boolean;
  at: { x: number; y: number };
  /** Opens Home, where a library is made or joined. */
  openHome(): void;
  choose(choice: LibraryChoice): void;
}): void {
  const { window, text, signedIn, isHere, online, at, choose } = options;
  const { isOffline, openHome } = options;
  const item = (
    label: string,
    checked: boolean,
    choice: () => LibraryChoice | null,
    icon: NativeImage
  ): MenuItemConstructorOptions => ({
    // A single one is taken for the mark of a key.
    label: label.replaceAll('&', '&&'),
    // Not "radio": a line between two of them would make them two groups.
    type: 'checkbox',
    checked,
    icon,
    click: () => {
      const chosen = isLocked() ? null : choice();
      if (chosen) choose(chosen);
    },
  });
  const heading = (label: string) => ({ label, enabled: false });
  const here = item(text.mac, isHere, () => 'mac', macIcon());
  const account = signedIn ? text.online : text.signIn;
  const items: MenuItemConstructorOptions[] =
    online.length === 0
      ? [item(account, !isHere, () => 'online', menuIcon(LOGO)), here]
      : [
          heading(text.inAccount),
          ...online.map(({ library, picture, isCurrent, hold }) =>
            item(
              library.name,
              isCurrent && !isHere,
              hold,
              menuIcon(picture || LOGO)
            )
          ),
          {
            label: text.joinLibrary,
            enabled: !isOffline,
            click: () => {
              if (!isLocked()) openHome();
            },
          },
          { type: 'separator' },
          heading(text.onThisMac),
          here,
        ];
  void whileOpen(
    (signal) =>
      new Promise<void>((resolve) => {
        const menu = Menu.buildFromTemplate(items);
        signal.addEventListener('abort', () => menu.closePopup(window));
        menu.popup({ window, ...at, callback: resolve });
      }),
    undefined
  );
}
