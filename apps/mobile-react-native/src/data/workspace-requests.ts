import { retryAfterSeconds } from '../auth/auth-result';
import type { SecurityChallenge } from '../auth/security-check';
import {
  asNonEmptyTrimmedString,
  isRecord,
  type JsonRecord,
} from '../logic/shared/json';
import {
  authorized,
  type AuthorizedOptions,
  joinUrl,
  NotSentError,
} from './authorized';
import { OfflineError, type RawResponse } from './request';

export type RequestFailure =
  /** The session ended, or the account needs its second step again. */
  | 'signInAgain'
  | 'forbidden'
  /** The workspace does not use this feature. */
  | 'notEnabled'
  | 'rateLimited'
  /** Nothing was sent, or a read got no answer. */
  | 'offline'
  | 'unavailable'
  | 'malformed'
  /** A write left the phone without a clear answer, so it may have worked. */
  | 'unconfirmed'
  | 'securityCheck'
  /** What the request was about is not there any more. */
  | 'gone'
  /** The server holds something that does not fit this change. */
  | 'conflict'
  | 'refused'
  /** The account or workspace on screen changed. Nobody waits for this. */
  | 'stopped';

export class RequestError extends Error {
  constructor(
    readonly failure: RequestFailure,
    /** The server's own words, to tell its answers apart. Never shown. */
    readonly reason: string | null = null,
    /** Seconds until the server takes it, when it said so. */
    readonly retryAfter: number | null = null
  ) {
    super(`RequestError(${failure})`);
    this.name = 'RequestError';
  }
}

/** `stopped` for anything thrown after `signal` was aborted. */
export function requestFailureOf(
  error: unknown,
  signal: AbortSignal
): RequestFailure {
  if (signal.aborted) return 'stopped';
  if (error instanceof RequestError) return error.failure;
  throw error;
}

const CHALLENGE_HEADER = 'x-abuse-challenge';
const CHECK_TOKEN_HEADER = 'x-tuturuuu-turnstile-token';

/** A second check would replace one that is still open, so they take turns. */
function oneCheckAtATime(challenge: SecurityChallenge) {
  let last: Promise<unknown> = Promise.resolve();
  return {
    get required() {
      return challenge.required;
    },
    obtain(signal: AbortSignal): Promise<string | null> {
      const token = last.then(() =>
        signal.aborted ? null : challenge.obtain(signal)
      );
      last = token.catch(() => undefined);
      return token;
    },
  } satisfies SecurityChallenge;
}

export type RequestAccess = AuthorizedOptions & {
  readonly base: string;
  readonly challenge: SecurityChallenge;
};

/**
 * Reads and writes one of the server's hosts with the person's access token. A
 * write counts as done only after a readable success answer. Every call stops
 * with `stopped` once its signal is aborted.
 */
export class WorkspaceRequests {
  private readonly options: RequestAccess;

  constructor(options: RequestAccess) {
    this.options = {
      ...options,
      challenge: oneCheckAtATime(options.challenge),
    };
  }

  async read(path: string, signal: AbortSignal): Promise<JsonRecord> {
    const body = parse(await this.get(path, signal));
    if (!body) throw new RequestError('malformed');
    return body;
  }

  /** For a route that answers with a bare list. */
  async readList(
    path: string,
    signal: AbortSignal
  ): Promise<readonly unknown[]> {
    const body = parseJson(await this.get(path, signal));
    if (!Array.isArray(body)) throw new RequestError('malformed');
    return body;
  }

  private async get(path: string, signal: AbortSignal): Promise<string> {
    const answer = await this.send('GET', path, undefined, signal);
    throwFailure(answer);
    return answer.body;
  }

  async write(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    payload: object | undefined,
    signal: AbortSignal
  ): Promise<{ status: number; body: JsonRecord }> {
    const text = payload && JSON.stringify(payload);
    let answer = await this.send(method, path, text, signal);
    if (isChallenged(answer)) {
      // The server asks before it does anything, so the repeat is the first
      // time the change is made.
      const token = await this.options.challenge.obtain(signal);
      if (signal.aborted) throw new RequestError('stopped');
      if (!token) throw new RequestError('securityCheck');
      answer = await this.send(method, path, text, signal, {
        [CHECK_TOKEN_HEADER]: token,
      });
    }
    throwFailure(answer, 'unconfirmed');
    const body = parse(answer.body);
    if (!body) throw new RequestError('unconfirmed');
    return { status: answer.status, body };
  }

  private async send(
    method: string,
    path: string,
    body: string | undefined,
    signal: AbortSignal,
    headers?: Record<string, string>
  ): Promise<RawResponse> {
    const goOn = () => {
      if (signal.aborted) throw new RequestError('stopped');
    };
    goOn();
    let answer: RawResponse | null;
    try {
      answer = await authorized(
        this.options,
        joinUrl(this.options.base, path),
        { method, body, headers },
        goOn
      );
    } catch (error) {
      goOn();
      if (!(error instanceof OfflineError)) throw error;
      throw new RequestError(
        method === 'GET' || error instanceof NotSentError
          ? 'offline'
          : 'unconfirmed'
      );
    }
    goOn();
    if (!answer) throw new RequestError('signInAgain');
    return answer;
  }
}

export const workspacePath = (id: string) =>
  `/api/v1/workspaces/${encodeURIComponent(id)}`;

const isChallenged = ({ status, headers }: RawResponse) =>
  status === 403 && headers.get(CHALLENGE_HEADER) !== null;

function throwFailure(
  answer: RawResponse,
  serverFault: RequestFailure = 'unavailable'
): void {
  const { status, headers, body } = answer;
  if (status >= 200 && status < 300) return;
  const { error, retryAfter }: JsonRecord = parse(body) ?? {};
  throw new RequestError(
    isChallenged(answer)
      ? 'securityCheck'
      : (failureOf(status, body) ?? serverFault),
    asNonEmptyTrimmedString(error),
    retryAfterSeconds(retryAfter ?? headers.get('retry-after')) ?? null
  );
}

function failureOf(status: number, body: string): RequestFailure | null {
  switch (status) {
    case 401:
      return 'signInAgain';
    case 403:
      return body.includes('MFA_REQUIRED') ? 'signInAgain' : 'forbidden';
    case 404:
    case 410:
      return 'gone';
    case 409:
      return 'conflict';
    case 429:
      return 'rateLimited';
    // The server lacks something for this request and did nothing.
    case 501:
      return 'unavailable';
    default:
      return status >= 400 && status < 500 ? 'refused' : null;
  }
}

function parse(body: string): JsonRecord | null {
  const value = parseJson(body);
  return isRecord(value) ? value : null;
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}
