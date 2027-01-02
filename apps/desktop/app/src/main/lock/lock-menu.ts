import type { MenuItemConstructorOptions } from 'electron';
import { timesWith } from '../../shared/lock.ts';
import { PRODUCT_NAME } from '../config.ts';
import type { LockSettings } from './settings.ts';
import type { LockText } from './text.ts';

/** Lumen already uses Command-Shift-L, and macOS Control-Command-Q. */
export const LOCK_KEYS = 'Ctrl+Cmd+L';

export type LockActions = {
  settings: Readonly<LockSettings>;
  lockNow(): void;
  unlock(): void;
  turn(on: boolean): Promise<void>;
  after(minutes: number): Promise<void>;
};

/** The menu of the app, as macOS lays it out, with these in it. */
export const appMenu = (
  about: MenuItemConstructorOptions,
  items: MenuItemConstructorOptions[]
): MenuItemConstructorOptions => ({
  label: PRODUCT_NAME,
  submenu: [
    about,
    { type: 'separator' },
    ...items,
    { type: 'separator' },
    { role: 'services' },
    { type: 'separator' },
    { role: 'hide' },
    { role: 'hideOthers' },
    { role: 'unhide' },
    { type: 'separator' },
    { role: 'quit' },
  ],
});

export const lockItems = (
  t: LockText,
  { settings: { on, after }, lockNow, turn, after: choose }: LockActions
): MenuItemConstructorOptions[] => [
  { label: t.now, accelerator: LOCK_KEYS, enabled: on, click: lockNow },
  {
    label: t.lock,
    submenu: [
      { label: t.on, type: 'checkbox', checked: on, click: () => turn(!on) },
      { type: 'separator' },
      ...timesWith(after).map((minutes) => ({
        label: t.time(minutes),
        type: 'radio' as const,
        enabled: on,
        checked: minutes === after,
        click: () => choose(minutes),
      })),
    ],
  },
];

/** All of the menu while the app is locked. Nothing in it leads past that. */
export const lockedMenu = (
  t: LockText,
  about: string,
  { unlock }: LockActions
): MenuItemConstructorOptions[] => [
  appMenu({ label: about, enabled: false }, [
    { label: t.unlock, click: unlock },
  ]),
  { role: 'windowMenu' },
];
