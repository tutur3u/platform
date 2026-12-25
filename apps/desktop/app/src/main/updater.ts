import { UPDATE_RELEASES_URL } from './config.ts';

/** The part of Electron's `autoUpdater` this app relies on. */
export type UpdateBackend = {
  setFeedURL(options: { url: string; serverType: 'json' }): void;
  checkForUpdates(): void;
  quitAndInstall(): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'update-downloaded', listener: () => void): unknown;
};

export type UpdaterOptions = {
  feedUrl: string | null;
  isPackaged: boolean;
  platform: string;
  /** Loaded only when updates can run, so local runs never touch it. */
  loadBackend: () => UpdateBackend;
  log?: (message: string) => void;
  /** Something went wrong, perhaps only the connection. */
  failed?: () => void;
  /**
   * macOS has found the downloaded update to be ours, and nothing is offered
   * yet. If this throws, the update is not installed.
   */
  unpacked: () => void;
  /** An update is downloaded and can be installed. */
  ready?: () => void;
};

export type Updater = {
  status:
    | 'enabled'
    | 'no-feed'
    | 'development'
    | 'unsupported-platform'
    | 'invalid-feed'
    | 'unavailable';
  check(): void;
  /** Installs a downloaded update and opens the app again. */
  install(): void;
};

/**
 * Where this account may not replace the app, macOS asks for the password of
 * an administrator once the update is downloaded. These are its codes for
 * "Cancel" and for no right password.
 */
const REFUSED: readonly unknown[] = [-60006, -60005];

const isRefused = (error: Error & { code?: unknown; domain?: unknown }) =>
  error.domain === 'NSOSStatusErrorDomain' && REFUSED.includes(error.code);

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
  ready = () => {},
}: UpdaterOptions): Updater {
  const inert = (status: Updater['status']): Updater => ({
    status,
    check() {},
    install() {},
  });
  if (feedUrl === null) return inert('no-feed');
  if (!isPackaged) return inert('development');
  if (platform !== 'darwin') return inert('unsupported-platform');
  if (!isReleaseFeed(feedUrl)) return inert('invalid-feed');

  const report = (error: unknown) => {
    log(
      `[updater] ${error instanceof Error ? error.message : 'Unknown error'}`
    );
    failed();
  };
  // macOS installs a downloaded update when the app quits.
  let downloaded = false;
  // Another look would download it all and ask again. The next start may.
  let refused = false;
  try {
    const backend = loadBackend();
    backend.on('error', (error) => {
      refused ||= isRefused(error);
      report(error);
    });
    backend.on('update-downloaded', () => {
      try {
        unpacked();
      } catch (error) {
        refused = true;
        report(error);
        return;
      }
      downloaded = true;
      ready();
    });
    backend.setFeedURL({ url: feedUrl, serverType: 'json' });
    return {
      status: 'enabled',
      check() {
        if (downloaded || refused) return;
        try {
          backend.checkForUpdates();
        } catch (error) {
          report(error);
        }
      },
      install() {
        try {
          backend.quitAndInstall();
        } catch (error) {
          report(error);
        }
      },
    };
  } catch (error) {
    report(error);
    return inert('unavailable');
  }
}
