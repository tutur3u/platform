import type { CommitFact } from '@tuturuuu/roadmap-core/insights/commits.ts';
import { localDay } from '@tuturuuu/roadmap-core/live/feed.ts';

/**
 * Commit pages one scheduled run may read. Main lands thousands of commits a
 * month, so a full thirty-day read takes several runs; each run resumes the
 * pinned walk where the last one stopped and stays inside GitHub's anonymous
 * hourly quota together with the main and pull request reads.
 */
export const LEDGER_PAGE_BUDGET = 20;

const LOW_QUOTA = 2;
const REPO = 'https://api.github.com/repos/tutur3u/platform';
const META = 'ledger:meta';
const DAY_PREFIX = 'ledger:day:';
const SHA = /^[a-f0-9]{40}$/;
const SUBJECT_LIMIT = 300;

/** sha, committer time, subject, author login, author email, parent SHAs. */
export type LedgerFact = [string, string, string, string, string, string[]];

/**
 * A walk lists commits reachable from a pinned `target`, newest first, down
 * to `stop` (the previous complete head) or the window start `since`. Pages of
 * a pinned SHA are stable, so a walk resumes by page number across runs.
 */
export type LedgerWalk = {
  target: string;
  since: string;
  page: number;
  stop: string | null;
};

export type LedgerMeta = { head: string | null; walk: LedgerWalk | null };

/** The subset of a Durable Object's synchronous KV storage the ledger uses. */
export type LedgerStore = {
  get<T>(key: string): T | undefined;
  put<T>(key: string, value: T): void;
  delete(key: string): unknown;
  list<T>(options: { prefix: string }): Iterable<[string, T]>;
};

export type LedgerContext = {
  store: LedgerStore;
  /** Applies one page of writes atomically; skips them when it returns false. */
  commit: (write: () => void) => boolean;
};

export type GitHubFetch = (url: string) => Promise<Response>;

/** First instant of the window: Vietnam midnight `days - 1` days before now. */
export function windowStart(now: number, days: number) {
  const day = 86_400_000;
  const offset = 7 * 3_600_000;
  return new Date(
    Math.floor((now + offset) / day) * day - offset - (days - 1) * day
  ).toISOString();
}

export function readMeta(store: LedgerStore): LedgerMeta {
  return store.get<LedgerMeta>(META) ?? { head: null, walk: null };
}

function parseRow(row: unknown): LedgerFact {
  const { sha, commit, author, parents } = (row ?? {}) as {
    sha?: unknown;
    commit?: {
      message?: unknown;
      committer?: { date?: unknown };
      author?: { email?: unknown };
    };
    author?: { login?: unknown } | null;
    parents?: unknown;
  };
  const at = commit?.committer?.date;
  const message = commit?.message;
  if (
    typeof sha !== 'string' ||
    !SHA.test(sha) ||
    typeof at !== 'string' ||
    !Number.isFinite(Date.parse(at)) ||
    typeof message !== 'string'
  )
    throw new Error('Malformed GitHub commit');
  const parentShas = Array.isArray(parents)
    ? parents.flatMap((parent: unknown) => {
        const value =
          parent && typeof parent === 'object' && 'sha' in parent
            ? parent.sha
            : null;
        return typeof value === 'string' && SHA.test(value) ? [value] : [];
      })
    : [];
  const login = author?.login;
  const email = commit?.author?.email;
  return [
    sha,
    new Date(at).toISOString(),
    (message.split('\n', 1)[0] ?? '').slice(0, SUBJECT_LIMIT),
    typeof login === 'string' ? login : '',
    typeof email === 'string' ? email : '',
    parentShas,
  ];
}

function mergeFacts(store: LedgerStore, facts: readonly LedgerFact[]) {
  const byDay = new Map<string, LedgerFact[]>();
  for (const fact of facts) {
    const day = localDay(fact[1]);
    byDay.set(day, [...(byDay.get(day) ?? []), fact]);
  }
  for (const [day, incoming] of byDay) {
    const key = `${DAY_PREFIX}${day}`;
    const stored = store.get<LedgerFact[]>(key) ?? [];
    const known = new Set(stored.map(([sha]) => sha));
    const added = incoming.filter(([sha]) => !known.has(sha));
    if (added.length) store.put(key, [...stored, ...added]);
  }
}

/**
 * Advances the ledger toward `head` by at most `budget` commit pages. Every
 * page is stored with the walk's next page in one write, so an interrupted run
 * loses at most the page in flight. A resumed walk ends at the head it pinned,
 * so a second walk then covers the commits main gained since. Returns whether
 * the ledger now reaches `head`; the caller publishes a snapshot only then.
 */
export async function advanceLedger(
  { store, commit }: LedgerContext,
  github: GitHubFetch,
  head: string,
  since: string,
  budget = LEDGER_PAGE_BUDGET
): Promise<{ complete: boolean; pages: number }> {
  const meta = readMeta(store);
  if (!meta.walk && meta.head === head) return { complete: true, pages: 0 };
  let reached = meta.head;
  let walk: LedgerWalk = meta.walk ?? {
    target: head,
    since,
    page: 1,
    stop: meta.head,
  };
  for (let pages = 1; pages <= budget; pages += 1) {
    const query = new URLSearchParams({
      sha: walk.target,
      since: walk.since,
      per_page: '100',
      page: String(walk.page),
    });
    const reply = await github(`${REPO}/commits?${query}`);
    if (!reply.ok) throw new Error('GitHub commits unavailable');
    const rows: unknown = await reply.json();
    if (!Array.isArray(rows) || rows.length > 100)
      throw new Error('Malformed GitHub commit page');
    const facts = rows.map(parseRow);
    const done =
      facts.some(([sha]) => sha === walk.stop) ||
      !/rel="next"/.test(reply.headers.get('link') ?? '');
    const next: LedgerMeta = done
      ? { head: walk.target, walk: null }
      : { head: reached, walk: { ...walk, page: walk.page + 1 } };
    const written = commit(() => {
      mergeFacts(store, facts);
      store.put(META, next);
    });
    if (!written) throw new Error('Refresh slot superseded');
    if (done && walk.target === head) return { complete: true, pages };
    // Stop with the cursor stored while a few core requests remain, instead
    // of spending the last ones and being refused mid-run.
    const remaining = Number(reply.headers.get('x-ratelimit-remaining'));
    if (
      reply.headers.get('x-ratelimit-remaining') !== null &&
      remaining <= LOW_QUOTA
    )
      return { complete: false, pages };
    if (done) {
      reached = walk.target;
      walk = { target: head, since, page: 1, stop: reached };
    } else walk = next.walk as LedgerWalk;
  }
  return { complete: false, pages: budget };
}

/** Drops whole Vietnam days that fall before the window. */
export function pruneLedger(store: LedgerStore, fromDay: string) {
  const stale = [...store.list<LedgerFact[]>({ prefix: DAY_PREFIX })]
    .map(([key]) => key)
    .filter((key) => key.slice(DAY_PREFIX.length) < fromDay);
  for (const key of stale) store.delete(key);
}

/** Every stored commit from `fromDay` on, as commit facts and parent links. */
export function readLedger(store: LedgerStore, fromDay: string) {
  const facts: CommitFact[] = [];
  const parentsBySha = new Map<string, string[]>();
  for (const [key, rows] of store.list<LedgerFact[]>({ prefix: DAY_PREFIX })) {
    if (key.slice(DAY_PREFIX.length) < fromDay) continue;
    for (const [sha, at, subject, authorName, authorEmail, parents] of rows) {
      parentsBySha.set(sha, parents);
      facts.push({
        sha,
        at,
        subject,
        authorName,
        authorEmail,
        files: [],
        inProduction: false,
      });
    }
  }
  return { facts, parentsBySha };
}

/**
 * The main head the last complete walk reached. A run stores it before it
 * reads pull requests, so it stands even when that later read is refused.
 */
export function ledgerMain(
  store: LedgerStore,
  facts: readonly Pick<CommitFact, 'sha' | 'at'>[]
) {
  const { head } = readMeta(store);
  const fact = head ? facts.find(({ sha }) => sha === head) : undefined;
  return fact ? { sha: fact.sha, at: fact.at } : null;
}
