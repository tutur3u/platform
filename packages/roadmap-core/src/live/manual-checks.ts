/**
 * Checks made by hand, for apps whose production version cannot be read. The
 * records (content/manual-checks.ts) say who checked which release, when, and
 * where the evidence is. The build publishes only what status needs: the item,
 * the app, the release and the time.
 *
 * A check counts for the release that was checked and no other. It stops
 * counting once a newer release is recorded, once the app reports another
 * version, or after MANUAL_CHECK_MAX_AGE_MS, since such an app can ship without
 * this page seeing it. Pure and portable.
 */
import { isoTime } from './model.ts';

export type ManualCheck = {
  /** The deployed app that was checked. */
  app: string;
  /** Full SHA of the release that was running. */
  release: string;
  /** ISO time of the check. */
  checkedAt: string;
  /** GitHub login of who checked. It stays out of the page data. */
  by: string;
  /** Link to the evidence. It stays out of the page data. */
  evidence: string;
  /** Deliverables seen working; none only records that a release shipped. */
  items: string[];
};

/** What the page may know about a check. */
export type PublicCheck = {
  item: string;
  app: string;
  release: string;
  at: string;
};

/**
 * The apps whose version this page cannot read, the only ones a check can
 * speak for: two Workers publish none, and Mastermind's answer is behind the
 * staff sign-in. Take an app off this list in the change that makes its
 * version readable: its checks end for good, also while a later probe fails.
 */
export const UNREADABLE_APPS: readonly string[] = [
  'cron-control',
  'mastermind',
  'meet-realtime',
];

export const MANUAL_CHECK_MAX_AGE_MS = 14 * 86_400_000;
const SHA = /^[a-f0-9]{40}$/;
const LOGIN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
const MAX_CHECKS = 2000;

/**
 * The checks no other release has followed. One recorded later ends them, and
 * so does one recorded at the same time, since the order is then unknown.
 * Going back to an earlier release needs a new check.
 */
export function publicChecks(records: readonly ManualCheck[]): PublicCheck[] {
  return records
    .filter(
      ({ app, release, checkedAt }) =>
        !records.some(
          (other) =>
            other.app === app &&
            other.release !== release &&
            Date.parse(other.checkedAt) >= Date.parse(checkedAt)
        )
    )
    .flatMap(({ app, release, checkedAt, items }) =>
      items.map((item) => ({ item, app, release, at: checkedAt }))
    );
}

/** What is wrong with the records. */
export function manualCheckProblems(
  records: readonly ManualCheck[],
  /** Each item that cites commits only, with the apps that serve it. */
  apps: ReadonlyMap<string, readonly string[]>
): string[] {
  return records.flatMap((record, at) => {
    const problems = [
      UNREADABLE_APPS.includes(record.app)
        ? ''
        : `${record.app} has a version the page can read, so it needs no check`,
      SHA.test(record.release) ? '' : 'release is not a full commit SHA',
      isTime(record.checkedAt) ? '' : 'checkedAt is not a full ISO time',
      LOGIN.test(record.by) ? '' : 'by is not a GitHub login',
      /^https:\/\/\S+$/.test(record.evidence) ? '' : 'evidence is not a link',
      ...record.items.map((item) =>
        apps.get(item)?.includes(record.app)
          ? ''
          : `${item} is not an item ${record.app} delivers by cited commits`
      ),
    ];
    return problems
      .filter(Boolean)
      .map((problem) => `check ${at + 1}: ${problem}`);
  });
}

function isTime(value: string) {
  return (
    /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value) && !Number.isNaN(Date.parse(value))
  );
}

/** A strict read of the build's checks; throws on anything malformed. */
export function parseChecks(value: unknown, until: string): PublicCheck[] {
  if (!Array.isArray(value) || value.length > MAX_CHECKS)
    throw new Error('checks');
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new Error('check');
    const check = entry as Record<string, unknown>;
    if (Object.keys(check).sort().join(',') !== 'app,at,item,release')
      throw new Error('check fields');
    const { app, item, release } = check;
    if (typeof app !== 'string' || typeof item !== 'string')
      throw new Error('check item');
    if (typeof release !== 'string' || !SHA.test(release))
      throw new Error('check release');
    const at = isoTime(check.at, 'check');
    if (Date.parse(at) > Date.parse(until)) throw new Error('future check');
    return { item, app, release, at };
  });
}

/**
 * Whether `check` can still describe what its app serves at `now`. One
 * observed version that differs is enough to end it.
 */
export function checkCurrent(
  check: PublicCheck,
  served: readonly string[],
  now: number
) {
  const age = now - Date.parse(check.at);
  return (
    UNREADABLE_APPS.includes(check.app) &&
    age >= 0 &&
    age <= MANUAL_CHECK_MAX_AGE_MS &&
    served.every((version) => version === check.release)
  );
}
