import type { UpdateNow } from '../shared/settings.ts';
import { UPDATE_RELEASES_URL } from './config.ts';
import { begins, mayBegin } from './offline/under-way.ts';

/** The part of Electron's `autoUpdater` this app relies on. */
export type UpdateBackend = {
  setFeedURL(options: { url: string; serverType: 'json' }): void;
  checkForUpdates(): void;
  /** Quits, and opens the new version. */
  quitAndInstall(): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(
    event:
      | 'checking-for-update'
      | 'update-available'
      | 'update-not-available'
      | 'update-downloaded',
    listener: () => void
  ): unknown;
};

export type UpdaterOptions = {
  feedUrl: string | null;
  isPackaged: boolean;
  platform: string;
  /** Loaded only when updates can run, so local runs never touch it. */
  loadBackend: () => UpdateBackend;
  log?: (message: string) => void;
  /**
   * Something went wrong, perhaps only the connection. `isFinal`: this run tries
   * no more.
   */
  failed?: (isFinal: boolean) => void;
  /**
   * macOS has found the downloaded update to be ours, and nothing is offered
   * yet. If this throws, the update is not installed.
   */
  unpacked: () => void;
  /** `now` is another one. */
  changed?: () => void;
};

export type Updater = {
  status:
    | 'enabled'
    | 'no-feed'
    | 'development'
    | 'unsupported-platform'
    | 'invalid-feed'
    | 'unavailable';
  /** What it is doing. Null where it does nothing. */
  readonly now: UpdateNow | null;
  check(): void;
  /** macOS loaded a version that is not ours. This run looks for no other. */
  readonly isRefused: boolean;
  /** Nobody gave macOS the OK of an administrator. It asks only if `again`. */
  readonly isDeclined: boolean;
  /** The person wants another try, after an OK that was not given. */
  again(): void;
  /** Only a version that macOS has verified. False: there is none. */
  install(): boolean;
};

/** The normalized address must be the same text, so `..` cannot leave the path. */
function isReleaseFeed(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.href === raw &&
      raw.startsWith(UPDATE_RELEASES_URL) &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

/**
 * Binds a feed when one is configured for a packaged macOS build. Any failure,
 * such as an unsigned build that macOS refuses to update, leaves the app
 * running without updates.
 */
export function createUpdater({
  feedUrl,
  isPackaged,
  platform,
  loadBackend,
  log = console.warn,
  unpacked,
  failed = () => {},
  changed = () => {},
}: UpdaterOptions): Updater {
  const inert = (status: Updater['status']): Updater => ({
    status,
    now: null,
    isRefused: false,
    isDeclined: false,
    again() {},
    check() {},
    install: () => false,
  });
  if (feedUrl === null) return inert('no-feed');
  if (!isPackaged) return inert('development');
  if (platform !== 'darwin') return inert('unsupported-platform');
  if (!isReleaseFeed(feedUrl)) return inert('invalid-feed');

  let now: UpdateNow = { is: 'idle', at: null };
  /** While macOS asks or downloads, Offline mode has to wait for it. */
  let ended: (() => void) | null = null;
  const become = (is: UpdateNow['is']) => {
    const isAnswer = is !== 'checking' && is !== 'loading';
    if (isAnswer) {
      ended?.();
      ended = null;
    }
    // A new version that is here already stays the news.
    const isOver = refused || declined;
    if ((now.is === 'ready' && !isOver) || (isOver && is !== 'failed')) return;
    now = { is, at: isAnswer ? Date.now() : now.at };
    changed();
  };
  const report = (error: unknown) => {
    declined ||= isDeclined(error);
    become('failed');
    log(
      `[updater] ${error instanceof Error ? error.message : 'Unknown error'}`
    );
    failed(refused || declined);
  };
  // macOS installs a downloaded update when the app quits.
  let downloaded = false;
  // Another look would download it all and fail again. The next start may.
  let refused = false;
  // Nothing is wrong with it, so the person may ask for it again.
  let declined = false;
  try {
    const backend = loadBackend();
    backend.on('error', report);
    backend.on('checking-for-update', () => become('checking'));
    backend.on('update-available', () => become('loading'));
    backend.on('update-not-available', () => become('none'));
    backend.on('update-downloaded', () => {
      if (refused || declined) return;
      try {
        unpacked();
      } catch (error) {
        refused = true;
        report(error);
        return;
      }
      downloaded = true;
      become('ready');
    });
    backend.setFeedURL({ url: feedUrl, serverType: 'json' });
    return {
      status: 'enabled',
      get now() {
        return now;
      },
      get isRefused() {
        return refused;
      },
      get isDeclined() {
        return declined;
      },
      again() {
        if (!declined) return;
        declined = downloaded = false;
        now = { is: 'idle', at: now.at };
      },
      check() {
        if (!mayBegin() || downloaded || refused || declined) return;
        ended ??= begins();
        try {
          backend.checkForUpdates();
        } catch (error) {
          report(error);
        }
      },
      install() {
        if (!downloaded || refused || declined) return false;
        try {
          backend.quitAndInstall();
          return true;
        } catch (error) {
          report(error);
          return false;
        }
      },
    };
  } catch (error) {
    refused = true;
    report(error);
    return inert('unavailable');
  }
}

// A cancelled or denied administrator request must not trigger another prompt
// by itself.
const DECLINED: readonly unknown[] = [-60006, -60005];
function isDeclined(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { domain, code } = error as { domain?: unknown; code?: unknown };
  return domain === 'NSOSStatusErrorDomain' && DECLINED.includes(code);
}
