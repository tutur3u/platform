import { inTime, readBytes, TooLarge, type Web } from '../account-web.ts';
import { APP_ORIGIN } from '../config.ts';
import { gateFetch } from '../offline/gate.ts';
import type { Fields } from '../../shared/places/contract.ts';
import { addressOf, type Route } from './app.ts';

const MOST_BYTES = 8 * 1_024 * 1_024;

/** Nothing has left this Mac. */
export class NotSent extends Error {
  readonly why: 'offline' | 'sign-in' | 'stopped';
  constructor(why: NotSent['why']) {
    super('Nothing was sent');
    this.why = why;
  }
}
/** A clear no. It did nothing over there. */
export class Said extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(status: number, code: string | null) {
    super(`The website said ${status}`);
    this.status = status;
    this.code = code;
  }
}
/** What came with a yes. */
export type Answer = {
  value: unknown;
  /** By the website's own clock, if the answer was made just now. */
  at: number | null;
};
/** No clear answer. What was to be written may be there, or not. */
export class NoWord extends Error {}

/** The sign-in of one person, taken from one store at one time. */
export type SignIn = {
  /** Never kept, written down or shown. */
  token: string;
  /** Of the same store as the token. */
  fetch: Web['fetch'];
};

/**
 * One request with the person's own token, and with nothing else that says who
 * it is. `unwanted` ends what only reads. What writes is never cut off by it.
 */
export async function askWebsite(
  { token, fetch }: SignIn,
  route: Route,
  workspace: string,
  given: Fields,
  body: Record<string, unknown> | undefined,
  unwanted: AbortSignal
): Promise<Answer> {
  const { method } = route;
  const address = `${APP_ORIGIN}${addressOf(route, workspace, given)}`;
  if ((method === 'GET') !== (body === undefined) && method !== 'DELETE')
    throw new Error('A request with the wrong content');
  let status: number;
  let value: unknown;
  let at: number | null;
  try {
    [status, value, at] = await inTime(
      async (stop) => {
        const answer = await gateFetch({ fetch }, address, {
          method,
          ...(body && { body: JSON.stringify(body) }),
          headers: {
            authorization: `Bearer ${token}`,
            ...(body && { 'content-type': 'application/json' }),
          },
          credentials: 'omit',
          cache: 'no-store',
          // The token goes to this address and nowhere else.
          redirect: 'error',
          signal: stop,
        });
        const bytes = answer.body
          ? await readBytes(answer, stop, MOST_BYTES)
          : Buffer.alloc(0);
        return [answer.status, readJson(bytes), madeAt(answer)] as const;
      },
      method === 'GET' ? unwanted : undefined
    );
  } catch (error) {
    // Nothing was written, and to ask again brings the same.
    if (method === 'GET' && error instanceof TooLarge) throw error;
    // Its own words could hold an address or a text.
    throw new NoWord('No clear answer');
  }
  if (status >= 500) throw new NoWord('The website could not say it');
  if (status >= 200 && status < 300) return { value, at };
  const { code } = (value ?? {}) as { code?: unknown };
  throw new Said(status, typeof code === 'string' ? code : null);
}

/** Null if anybody on the way may have kept it and given it again. */
function madeAt({ headers }: Response): number | null {
  const rules = (headers.get('cache-control') ?? '')
    .split(',')
    .map((rule) => rule.trim().toLowerCase());
  const isFresh = rules.includes('private') && rules.includes('no-store');
  if (!isFresh || headers.has('age')) return null;
  const at = Date.parse(headers.get('date') ?? '');
  return Number.isNaN(at) ? null : at;
}

/** Undefined for anything else, such as a page that asks who is there. */
function readJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
}
