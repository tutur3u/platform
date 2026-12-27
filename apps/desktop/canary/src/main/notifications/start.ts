import { session } from 'electron';
import { accountWeb } from '../account-renewal.ts';
import type { AppWindow } from '../app-window.ts';
import { SESSION_PARTITION, START_URL } from '../config.ts';
import { identityOf } from '../identity.ts';
import type { Libraries } from '../libraries/libraries.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import type { SettingsPages } from '../pages/settings-pages.ts';
import { watchSignIn } from '../sign-in-watch.ts';
import { NotificationsStore } from './store.ts';
import { notificationsTable } from './table.ts';
import type { UnreadSource } from './unread-source.ts';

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
  /** Called whenever the window switches into/out of "This Mac" or closes. */
  hereChanged(forceHere?: boolean): void;
};

/**
 * Starts the memory-only notifications store, its single unread-count source,
 * and the call table for the native Notifications page. Writes nothing to disk.
 *
 * Note: the desktop app does not yet have an offline mode toggle
 * (`apps/window.ts` hardcodes `isOffline: () => false`). `store` checks
 * `isOffline()` on every guard and `syncAvailability()` will handle offline
 * transitions once that mode exists.
 */
export function startNotifications(
  env: () => NotificationsEnv
): StartedNotifications {
  const web = session.fromPartition(SESSION_PARTITION);
  const { cookies } = web;
  const read = () => cookies.get({ url: START_URL });
  const isOffline = () => env().appWindow?.apps.isOffline() ?? false;
  const isHere = () => env().appWindow?.apps.isHere() ?? true;
  const workspaces = () => env().libraries?.all ?? [];

  const store = new NotificationsStore({
    webFor: accountWeb(web, isOffline),
    person: async () => identityOf(await read()),
    isLocked,
    isOffline,
    isHere,
    workspaces,
  });

  /** Only its own page: any other would ask its server for nothing. */
  const tellPage = () => {
    const { pages } = env();
    if (pages?.item === 'notifications') pages.changed();
  };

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
  cookies.on('changed', (_event, cookie) => signIn.changed(cookie));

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
    hereChanged(forceHere = false) {
      store.syncAvailability(forceHere);
      tellPage();
    },
  };
}

/** Lazy holder so `main.ts` stays minimal and can connect `onHere` cleanly. */
export function createNotifications() {
  let started: StartedNotifications | null = null;
  return {
    table(env: () => NotificationsEnv): OwnTable {
      started ??= startNotifications(env);
      return started.table;
    },
    get unread(): UnreadSource | null {
      return started?.unread ?? null;
    },
    hereChanged(forceHere = false): void {
      started?.hereChanged(forceHere);
    },
  };
}
