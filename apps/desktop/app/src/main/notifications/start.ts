import { powerMonitor } from 'electron';
import { accountWeb, LEFT_MS } from '../account-renewal.ts';
import type { AppWindow } from '../app-window.ts';
import { account } from '../active-account.ts';
import { identityOf, signInLastsMs } from '../identity.ts';
import type { Libraries } from '../libraries/libraries.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import type { SettingsPages } from '../pages/settings-pages.ts';
import { watchSignIn } from '../sign-in-watch.ts';
import { NotificationsStore } from './store.ts';
import { notificationsTable } from './table.ts';
import type { UnreadSource } from './unread-source.ts';

/** Beside the start, the focus of the window, and a click on the row. */
const EVERY_MS = 5 * 60_000;

export type NotificationsEnv = {
  appWindow: AppWindow | null;
  libraries: Libraries | undefined;
  settings: SettingsPages | null;
  /** What asks again when it is told. Null where the app has no pages. */
  pages: Pick<OwnPages, 'item' | 'changed'> | null | undefined;
};

export type StartedNotifications = {
  readonly table: OwnTable;
  readonly unread: UnreadSource;
  readonly store: NotificationsStore;
  /** The window has opened, closed or changed its place, or Offline mode has. */
  changed(): void;
};

/**
 * Starts the memory-only notifications store, its single unread-count source,
 * and the call table for the native Notifications page. Writes nothing to disk.
 * The number is the one of the account, so it is also asked for while the apps
 * are on this Mac. Nothing of this Mac leaves with it.
 */
export function startNotifications(
  env: () => NotificationsEnv
): StartedNotifications {
  const read = () => account.read();
  const isOffline = () => env().appWindow?.apps.isOffline() ?? false;
  const workspaces = () => env().libraries?.all ?? [];

  /** Only its own page: any other would ask its server for nothing. */
  const tellPage = () => {
    const { pages } = env();
    if (pages?.item === 'notifications') pages.changed();
  };

  const store = new NotificationsStore({
    webFor: accountWeb(account, isOffline),
    person: async () => identityOf(await read()),
    isLocked,
    isOffline,
    hasWindow: () => env().appWindow !== null,
    isWatched() {
      const window = env().appWindow?.window;
      return (
        window?.isVisible() === true &&
        !window.isMinimized() &&
        ['active', 'idle'].includes(powerMonitor.getSystemIdleState(60))
      );
    },
    signIn() {
      const web = account.store();
      return {
        endsSoon: async () => signInLastsMs(await web.read()) <= LEFT_MS,
        isThere: async () => identityOf(await web.read()) !== null,
      };
    },
    looked: tellPage,
    workspaces,
  });
  setInterval(() => void store.refresh('timer'), EVERY_MS).unref();

  onLockNews(() => {
    store.syncAvailability();
    tellPage();
  });

  const signIn = watchSignIn({
    read,
    onChanging() {
      store.signInChanging();
      tellPage();
    },
    onSettled(next) {
      store.signInSettled(next);
      tellPage();
    },
  });
  account.follow(signIn);

  const table = notificationsTable({
    store,
    workspaces,
    activeWorkspaceId() {
      const word = env().appWindow?.apps.workspace() ?? null;
      return word ? (env().libraries?.at(word)?.id ?? null) : null;
    },
    openWeb: (url) => env().appWindow?.open(url),
    openSettings: () => env().settings?.open('/settings/notifications'),
  });

  return {
    table,
    unread: store,
    store,
    changed() {
      store.syncAvailability();
      tellPage();
    },
  };
}

/** Starts with the first window, which also an app without pages has. */
export function createNotifications(env: () => NotificationsEnv) {
  let started: StartedNotifications | null = null;
  const start = () => (started ??= startNotifications(env));
  return {
    get table(): OwnTable {
      return start().table;
    },
    get unread(): UnreadSource {
      return start().unread;
    },
    changed(): void {
      started?.changed();
    },
  };
}
