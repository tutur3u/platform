/** The part of Electron's `autoUpdater` this app relies on. */
export type UpdateBackend = {
  setFeedURL(options: { url: string }): void;
  checkForUpdates(): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
};

export type UpdaterOptions = {
  feedUrl: string | null;
  isPackaged: boolean;
  platform: string;
  /** Loaded only when updates can run, so local runs never touch it. */
  loadBackend: () => UpdateBackend;
  log?: (message: string) => void;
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
};

function isSecureFeed(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password;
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
}: UpdaterOptions): Updater {
  const inert = (status: Updater['status']): Updater => ({
    status,
    check() {},
  });
  if (feedUrl === null) return inert('no-feed');
  if (!isPackaged) return inert('development');
  if (platform !== 'darwin') return inert('unsupported-platform');
  if (!isSecureFeed(feedUrl)) return inert('invalid-feed');

  const report = (error: unknown) =>
    log(
      `[updater] ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  try {
    const backend = loadBackend();
    backend.on('error', report);
    backend.setFeedURL({ url: feedUrl });
    return {
      status: 'enabled',
      check() {
        try {
          backend.checkForUpdates();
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
