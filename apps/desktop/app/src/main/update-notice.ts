import type { Session } from 'electron';
import { UPDATE_FEED_URL } from './config.ts';
import { gateFetch } from './offline/gate.ts';

/** The updater should have installed a version by then. */
const LATE_MS = 24 * 60 * 60 * 1000;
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
 * without one. It reads the same file and tells the person of a newer version
 * once the updater reports a fault or a day has passed. Nothing from the file
 * is shown or opened. Without an answer nothing happens.
 */
export function createUpdateNotice({
  version,
  load,
  now = Date.now,
  tell,
}: {
  /** Of this app. */
  version: string;
  load(): Promise<string>;
  now?: () => number;
  /** False if there is no window to show it in. */
  tell(): boolean;
}) {
  let hasFailed = false;
  let isTold = false;
  let newer: { version: string; published: number } | null = null;
  const consider = () => {
    if (isTold || !newer) return;
    if (hasFailed || now() - newer.published >= LATE_MS) isTold = tell();
  };
  return {
    /** The updater could not do its work. Also true while no file is there. */
    failed() {
      hasFailed = true;
      consider();
    },
    /** Comes just before each check of the updater. */
    async check() {
      hasFailed = false;
      const found = readRelease(await load().catch(() => ''));
      newer = found && isNewer(found.version, version) ? found : null;
      consider();
    },
  };
}
