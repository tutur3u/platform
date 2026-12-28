import {
  type Deployment,
  DEPLOYMENT_PLACES,
  DEPLOYMENT_STATUSES,
  type Deployments,
  type DeploymentsAsk,
} from '../../shared/team/deployments.ts';
import {
  count,
  isRecord,
  line,
  mayHoldAddress,
  mayHoldKey,
  only,
  personName,
} from './fields.ts';
import type { TeamScreen } from './screen.ts';

const ROWS = 25;
const MOST_CURSOR = 1_024;
/** Far more pages than anybody goes through. */
const MOST_PAGES = 200;

const oneOf = <One extends string>(
  list: readonly One[],
  value: unknown
): One | undefined => list.find((one) => one === value);

function wanted(value: unknown): DeploymentsAsk | null {
  const given = only(value, ['go', 'status', 'place']);
  if (!given) return null;
  const go = oneOf(['first', 'next', 'back'] as const, given.go);
  const status =
    given.status === null ? null : oneOf(DEPLOYMENT_STATUSES, given.status);
  const place =
    given.place === null ? null : oneOf(DEPLOYMENT_PLACES, given.place);
  return go && status !== undefined && place !== undefined
    ? { go, status, place }
    : null;
}

/** Only these fields leave the main process. Null: it isn't what we know. */
function rowOf(value: unknown): Deployment | null {
  if (!isRecord(value)) return null;
  const app = line(value.app, 80);
  const place = oneOf(DEPLOYMENT_PLACES, value.environment);
  const status = oneOf(DEPLOYMENT_STATUSES, value.status);
  const createdAt = count(value.createdAt);
  const finishedAt = count(value.finishedAt);
  const durationMs = count(value.durationMs);
  const confirmedLiveAt = count(value.confirmedLiveAt);
  // One that is missing or unknown is no reason to guess.
  if (!app || !place || !status || typeof createdAt !== 'number') return null;
  if (finishedAt === undefined || durationMs === undefined) return null;
  if (confirmedLiveAt === undefined || typeof value.current !== 'boolean')
    return null;
  const { author, commitMessage } = value;
  if (author !== null && !isRecord(author)) return null;
  const name = author === null ? null : author.login;
  if (commitMessage !== null && typeof commitMessage !== 'string') return null;
  if (name !== null && typeof name !== 'string') return null;
  // Looked at whole, before anything of it is cut.
  const said = commitMessage?.slice(0, 4_000).split(/[\r\n]/, 1)[0] ?? '';
  const title = line(said, 200);
  const isHidden =
    mayHoldKey(said) || mayHoldKey(title ?? '') || mayHoldAddress(said);
  return {
    app,
    place,
    status,
    current: value.current,
    createdAt,
    finishedAt,
    durationMs,
    confirmedLiveAt,
    title: isHidden ? null : title,
    isHidden,
    author: personName(name),
  };
}

function read(answer: unknown): {
  rows: Deployment[];
  matched: number;
  next: string | null;
  isIncomplete: boolean;
} | null {
  if (!isRecord(answer) || !Array.isArray(answer.rows)) return null;
  if (answer.rows.length > ROWS || !isRecord(answer.sources)) return null;
  const rows = answer.rows.map(rowOf);
  if (rows.some((row) => row === null)) return null;
  const { nextCursor } = answer;
  const matched = count(answer.matched);
  if (typeof matched !== 'number') return null;
  const isCursor =
    typeof nextCursor === 'string' &&
    nextCursor.length > 0 &&
    nextCursor.length <= MOST_CURSOR;
  if (nextCursor !== null && !isCursor) return null;
  return {
    rows: rows as Deployment[],
    matched,
    next: nextCursor as string | null,
    isIncomplete:
      answer.refreshFailed === true ||
      Object.values(answer.sources).some((state) => state !== 'ok'),
  };
}

/** The list of deployments, page by page. It only reads. */
export const deployments: TeamScreen<Deployments> = {
  id: 'deployments',
  isAnswer: (answer) => read(answer) !== null,
  open() {
    /** Where each page up to this one begins. The first has no mark. */
    let trail: (string | null)[] = [null];
    let next: string | null = null;
    let filter = '';
    return (value) => {
      const ask = wanted(value);
      if (!ask) return null;
      const mine = JSON.stringify([ask.status, ask.place]);
      const isSame = mine === filter;
      let way: (string | null)[] = [null];
      if (ask.go === 'next') {
        if (!isSame || next === null || trail.length >= MOST_PAGES) return null;
        way = [...trail, next];
      } else if (ask.go === 'back') {
        if (!isSame || trail.length < 2) return null;
        way = trail.slice(0, -1);
      }
      const query: Record<string, string> = { limit: String(ROWS) };
      if (ask.status) query.status = ask.status;
      if (ask.place) query.env = ask.place;
      const from = way.at(-1);
      if (from) query.cursor = from;
      return {
        query,
        show(answer) {
          const list = read(answer);
          if (!list) return null;
          [trail, next, filter] = [way, list.next, mine];
          return {
            rows: list.rows,
            matched: list.matched,
            hasNext: list.next !== null,
            hasBack: way.length > 1,
            isIncomplete: list.isIncomplete,
          };
        },
      };
    };
  },
};
