/** The updater should have installed a version by then. */
const LATE_MS = 24 * 60 * 60 * 1000;
/**
 * Downloads of one version that this app has outlived. One can come to nothing
 * without a fault, as when somebody opens the app again too soon.
 */
const FAILED_TIMES = 2;
/** The file has a few lines. Anything longer is not ours. */
const MOST_TEXT = 64 * 1024;
const VERSION = /^\d{1,9}(?:\.\d{1,9}){2}$/;

/** Whether the first of two versions such as 1.2.3 is the newer one. */
export function isNewer(one: string, other: string): boolean {
  if (!VERSION.test(one) || !VERSION.test(other)) return false;
  const [a, b] = [one, other].map((text) => text.split('.').map(Number));
  const at = a?.findIndex((part, index) => part !== b?.[index]) ?? -1;
  return at >= 0 && Number(a?.[at]) > Number(b?.[at]);
}

/** The version that the updater's file names, and when it came out. */
export function readRelease(
  text: string
): { version: string; published: number } | null {
  if (text.length > MOST_TEXT) return null;
  try {
    const file = JSON.parse(text);
    const version = file.currentRelease;
    const release = file.releases.find(
      (entry: { version: unknown }) => entry.version === version
    );
    const published = Date.parse(release.updateTo.pub_date);
    return VERSION.test(version) && Number.isFinite(published)
      ? { version, published }
      : null;
  } catch {
    return null;
  }
}

/**
 * A safety net below the updater, which works without a word and so also fails
 * without one. It reads the same file and tells the person of a newer version
 * once the updater reports a fault, once a version was downloaded twice and is
 * still not installed, or a day after it came out if the updater had the time
 * between two checks. Nothing from the file is shown or opened. Without an
 * answer nothing happens.
 */
export function createUpdateNotice({
  version,
  load,
  now = Date.now,
  tried,
  tell,
}: {
  /** Of this app. */
  version: string;
  load(): Promise<string>;
  now?: () => number;
  /** What was downloaded, also before this start. */
  tried: { add(version: string): void; times(version: string): number };
  /** False if there is no window to show it in. */
  tell(): boolean;
}) {
  let hasFailed = false;
  let isTold = false;
  let newer: { version: string; published: number } | null = null;
  /** The check before this one found the same version. */
  let hadTime = false;
  const consider = () => {
    if (isTold || !newer) return;
    const isLate = hadTime && now() - newer.published >= LATE_MS;
    if (hasFailed || isLate) isTold = tell();
  };
  return {
    /** The updater has it. macOS installs it when the app quits. */
    downloaded() {
      if (newer) tried.add(newer.version);
    },
    /** The updater could not do its work. Also true while no file is there. */
    failed() {
      hasFailed = true;
      consider();
    },
    /**
     * Whether the file names a newer version. Only then may the updater look,
     * so an older one in it never replaces this app. Neither does a file that
     * can't be read.
     */
    async check(): Promise<boolean> {
      hasFailed = false;
      const found = readRelease(await load().catch(() => ''));
      const last = newer?.version;
      newer = found && isNewer(found.version, version) ? found : null;
      hadTime = newer !== null && newer.version === last;
      if (newer && tried.times(newer.version) >= FAILED_TIMES) hasFailed = true;
      consider();
      return newer !== null;
    },
  };
}
