import type { Session } from 'electron';
import { UPDATE_FEED_URL } from './config.ts';
import { gateFetch } from './offline/gate.ts';

/** One fault may be a lost connection. The next try usually works. */
const FAULTS = 2;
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

/** The updater's file as it is now. Empty when there is none. */
export async function readFeed(
  web: Pick<Session, 'fetch'>,
  feedUrl = UPDATE_FEED_URL
): Promise<string> {
  const answer = await gateFetch(web, feedUrl ?? '', {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(30_000),
  });
  return answer.ok ? answer.text() : '';
}

/**
 * A safety net below the updater, which works without a word and so also fails
 * without one. It offers the download page only once the updater can't do its
 * work: macOS updates nothing here, refused the new version, failed twice in a
 * row, or had it ready in earlier runs that ended without it. How long a version
 * has been out says nothing about that. Nothing from the file is shown or
 * opened. Without an answer nothing happens.
 */
export function createUpdateNotice({
  version,
  load,
  tell,
  withdraw = () => {},
  isMissed = () => false,
}: {
  /** Of this app. */
  version: string;
  load(): Promise<string>;
  /** False if there is no window to show it in. */
  tell(): boolean;
  /** What was told is no longer true. */
  withdraw?(): void;
  /** Asked once a version is ready: earlier ones were, and never came. */
  isMissed?(): boolean;
}) {
  let faults = 0;
  /** No further try of this run can help. */
  let isHopeless = false;
  let isTold = false;
  let isReading = false;
  /** It came before the file was read. */
  let hasEarlyFault = false;
  let newer: string | null = null;
  const consider = () => {
    if (isTold || !newer) return;
    if (isHopeless || faults >= FAULTS) isTold = tell();
  };
  const count = () => {
    if (!newer) return;
    faults += 1;
    consider();
  };
  return {
    /** The updater could not do its work. `isFinal`: it won't try again. */
    failed(isFinal = false) {
      isHopeless ||= isFinal;
      if (isReading) hasEarlyFault = true;
      else count();
    },
    /** It answered, and there was nothing to load. */
    worked() {
      faults = 0;
    },
    /** macOS has the new version and installs it when the app quits. */
    ready() {
      faults = 0;
      withdraw();
      if (isMissed()) isHopeless = true;
      consider();
    },
    /** Comes just before each check of the updater. */
    async check() {
      isReading = true;
      hasEarlyFault = false;
      const found = readRelease(await load().catch(() => ''));
      newer = found && isNewer(found.version, version) ? found.version : null;
      isReading = false;
      if (hasEarlyFault) count();
      else consider();
    },
  };
}
