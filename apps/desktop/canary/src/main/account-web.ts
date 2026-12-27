import { APP_ORIGIN } from './config.ts';

export const LIMIT_MS = 10_000;
/** Some hundred times the usual answer. */
const MOST_BYTES = 256 * 1_024;
/**
 * Only for `readOpenTasks`, whose answer still holds every open task with its
 * description. Back to MOST_BYTES in the first build after the website's short
 * list (`view=glance`) is live, and before any public version has Home.
 */
const MOST_TASK_BYTES = 4 * 1_024 * 1_024;

/** The account answered, but not with what was asked. */
export class Refused extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`The account answered ${status}`);
    this.status = status;
  }
}
export class TooLarge extends Error {
  constructor() {
    super('The answer is too large');
  }
}

const UUID = '[\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12}';
const TASKS_AT = '/tasks/api/v1';
const MY_TASKS = `${TASKS_AT}/users/me/tasks` as const;
const SHORT = 'completedLimit=0&view=glance&limit=7';
/**
 * All that is asked of Tasks, which answers under our main address with an API
 * of its own. It hands Tasks only a part of the sign-in, which it can't change.
 */
const TASKS_PATHS = [
  `GET ${MY_TASKS}\\?wsId=${UUID}&isPersonal=(?:true|false)&${SHORT}`,
].map((path) => new RegExp(`^${path}$`));

/** An address of our website that the app may ask with the sign-in. */
export type AccountPath = `/api/${string}` | `${typeof TASKS_AT}/${string}`;

function isKnown(method: string, path: string): boolean {
  // As the address is read: ".." and "\\" lead somewhere else in it.
  const { origin, pathname, search } = new URL(path, APP_ORIGIN);
  if (origin !== APP_ORIGIN || `${pathname}${search}` !== path) return false;
  return (
    path.startsWith('/api/') ||
    TASKS_PATHS.some((known) => known.test(`${method} ${path}`))
  );
}

/** The session of the website. It alone holds the sign-in. */
export type Web = Pick<Electron.Session, 'fetch'>;
/**
 * The website for one person. A request may have to wait before it goes, so it
 * is not sent for anybody else, nor once `isCurrent` says that it is over. One
 * that nobody has asked for by a click must not renew the sign-in either.
 */
export type WebFor = (
  person: string,
  isCurrent: () => boolean,
  mayRenew?: boolean
) => Web;

/**
 * Runs it with a limit. An answer may begin and never come to its end, and the
 * next request waits for this one.
 */
export async function inTime<Answer>(
  run: (stop: AbortSignal) => Promise<Answer>,
  /** Nobody needs the answer any more. */
  unwanted?: AbortSignal
): Promise<Answer> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_answer, fail) => {
    const end = () => {
      fail(new Error('Nobody needs the answer'));
      stop.abort();
    };
    if (unwanted?.aborted) end();
    unwanted?.addEventListener('abort', end, { signal: stop.signal });
    timer = setTimeout(() => {
      fail(new Error('The account took too long'));
      stop.abort();
    }, LIMIT_MS);
  });
  try {
    return await Promise.race([run(stop.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The whole answer. It fails as soon as there is more than this. */
export async function readBytes(
  answer: Response,
  stop: AbortSignal,
  most: number
): Promise<Buffer> {
  const reader = answer.body?.getReader();
  if (!reader) throw new Error('Not an answer');
  const end = () => void reader.cancel().catch(() => {});
  stop.addEventListener('abort', end);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > most) {
      end();
      throw new TooLarge();
    }
    parts.push(value);
  }
  return Buffer.concat(parts, size);
}

async function ask(
  web: Web,
  path: AccountPath,
  stop: AbortSignal,
  init: RequestInit & { method: string }
): Promise<Response> {
  if (!isKnown(init.method, path)) throw new Error('Not an address to ask');
  const answer = await web.fetch(`${APP_ORIGIN}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
    // The sign-in goes to this address and nowhere else.
    redirect: 'error',
    signal: stop,
  });
  if (!answer.ok) throw new Refused(answer.status);
  return answer;
}

/** What the account of the person says at this address of our website. */
export const readAccountAt = (
  web: Web,
  path: AccountPath,
  unwanted?: AbortSignal
): Promise<unknown> =>
  inTime(async (stop) => {
    const answer = await ask(web, path, stop, { method: 'GET' });
    const bytes = await readBytes(answer, stop, MOST_BYTES);
    return JSON.parse(bytes.toString('utf8'));
  }, unwanted);

/**
 * The open tasks. It asks for the short list, but a website that doesn't know
 * it yet sends every task. `isLarge`: more than any other answer may be, so it
 * isn't asked for often.
 */
export const readOpenTasks = (
  web: Web,
  { id, personal }: { id: string; personal: boolean },
  unwanted?: AbortSignal
): Promise<{ value: unknown; isLarge: boolean }> =>
  inTime(async (stop) => {
    const whose = `wsId=${id}&isPersonal=${personal}`;
    const path = `${MY_TASKS}?${whose}&${SHORT}` as const;
    const answer = await ask(web, path, stop, { method: 'GET' });
    const bytes = await readBytes(answer, stop, MOST_TASK_BYTES);
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    return { value, isLarge: bytes.length > MOST_BYTES };
  }, unwanted);

export async function putAccountAt(
  web: Web,
  path: `/api/${string}`,
  value: unknown
): Promise<void> {
  const init = {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(value),
  };
  await inTime((stop) => ask(web, path, stop, init));
}

const NOTIFICATIONS_ITEM_PATH =
  /^\/api\/v1\/notifications\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type NotificationsPatchPath =
  | '/api/v1/notifications'
  | `/api/v1/notifications/${string}`;

export const isNotificationsPatchPath = (
  path: string
): path is NotificationsPatchPath =>
  path === '/api/v1/notifications' || NOTIFICATIONS_ITEM_PATH.test(path);

/**
 * PATCH is restricted to the two notification routes on APP_ORIGIN. It takes no
 * signal: its answer may bring the next sign-in, so only the limit ends it.
 */
export async function patchNotificationsAt(
  web: Web,
  path: NotificationsPatchPath,
  value: unknown
): Promise<void> {
  if (!isNotificationsPatchPath(path))
    throw new Error('Address not allowed for PATCH');
  const init = {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(value),
  };
  await inTime((stop) => ask(web, path, stop, init));
}
