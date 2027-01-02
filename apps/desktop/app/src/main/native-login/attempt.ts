import { APP_ORIGIN } from '../config.ts';

/** Its answer, or the refusal before it, says whether a step is left. */
const STATUS = '/api/auth/mfa/totp/assurance-level';
const LOGIN = '/api/v1/auth/password-login';
/** Takes the code. The website finds the authenticator itself. */
const CODE = '/api/v1/auth/mfa/totp/complete';
/** Begins a sign-in in the browser, and turns its answer into a session. */
const START = '/api/v1/auth/desktop-sign-in/start';
const EXCHANGE = '/api/v1/auth/desktop-sign-in/exchange';
const SIGN_OUT = '/api/auth/logout';
/** Says that the app asks and no page does. The session is still checked. */
const FROM_APP = { 'x-tuturuuu-account-action': '1' };
const LIMIT_MS = 20_000;
const MOST_WAIT_S = 24 * 60 * 60;

/**
 * `refused`: the website said no. `offline`: nothing came back. `again`: this
 * sign-in is over, and the next one begins with the password.
 */
type Plain =
  | 'primary'
  | 'factor'
  | 'complete'
  | 'again'
  | 'refused'
  | 'offline'
  | 'unavailable';
/** `wait`: too many tries. In so many seconds the website looks again. */
export type Answer =
  | { step: Plain }
  | { step: 'wait'; seconds: number }
  | { step: 'started'; attempt: string };
/** What the check for people gave. False: the person has closed it. */
export type Check = () => Promise<string | null | false>;
type Fetch = (address: string, init: RequestInit) => Promise<Response>;

/** The website has no such address yet, or it is down. */
class Unavailable extends Error {}
class Refused extends Error {}
/** This sign-in can't be finished any more. */
class Over extends Error {}
/** The website lets nobody go on before the second step. */
class StepLeft extends Error {}
class Wait extends Error {
  readonly seconds: number;
  constructor(seconds: number) {
    super('Too many tries');
    this.seconds = seconds;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A name without "@" belongs to our own address, as on the website. */
export function asEmail(given: unknown): string | null {
  if (typeof given !== 'string') return null;
  const name = given.trim();
  const email = name.includes('@') ? name : `${name}@tuturuuu.com`;
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email)
    ? email
    : null;
}

/** Seconds until the next try. A minute when the website doesn't say. */
function waitOf(value: Record<string, unknown>): number {
  const { retryAfter } = value;
  return typeof retryAfter === 'number' && retryAfter > 0
    ? Math.min(Math.ceil(retryAfter), MOST_WAIT_S)
    : 60;
}

/**
 * One sign-in, in a store of its own. The website decides at each step, and
 * nothing here counts as signed in before it says that no step is left. One
 * call sends each thing once: another try needs another click. It keeps no
 * password and no code, and says nothing of them in an error. `end` signs out
 * what has begun and will not be used.
 */
export function loginAttempt(
  request: Fetch,
  language: 'en' | 'vi',
  check: Check,
  lifetime: AbortSignal
) {
  let isSecond = false;
  let isBusy = false;
  let isOver = false;
  /** The website may have a session of this try. */
  let hasBegun = false;
  let last: Promise<unknown> = Promise.resolve();

  const ask = async (
    path: string,
    body?: Record<string, unknown>
  ): Promise<Record<string, unknown>> => {
    lifetime.throwIfAborted();
    const answer = await request(APP_ORIGIN + path, {
      method: body ? 'POST' : 'GET',
      ...(body && {
        body: JSON.stringify(body),
        headers: {
          'content-type': 'application/json',
          ...(path === CODE && FROM_APP),
        },
      }),
      // Nothing may be in the store before a code is exchanged.
      credentials: path === START ? 'omit' : 'include',
      cache: 'no-store',
      // The password goes to this address and nowhere else.
      redirect: 'error',
      // What makes a session goes on after a cancel. Without its answer nobody
      // could sign that session out.
      signal: [LOGIN, EXCHANGE].includes(path)
        ? AbortSignal.timeout(LIMIT_MS)
        : AbortSignal.any([lifetime, AbortSignal.timeout(LIMIT_MS)]),
    });
    const isJson = answer.headers
      .get('content-type')
      ?.includes('application/json');
    const value: unknown = isJson ? await answer.json() : null;
    lifetime.throwIfAborted();
    if (answer.status === 429)
      throw new Wait(isRecord(value) ? waitOf(value) : 60);
    if (answer.status === 404 || answer.status >= 500) throw new Unavailable();
    if (
      answer.status === 403 &&
      isRecord(value) &&
      value.code === 'MFA_REQUIRED'
    )
      throw new StepLeft();
    if (answer.status === 401 && isSecond) throw new Over();
    if (answer.status !== 200) throw new Refused();
    if (!isRecord(value)) throw new Unavailable();
    return value;
  };

  /** Whether the website still wants the second step. It alone decides. */
  const isLeft = async (): Promise<boolean> => {
    try {
      const { currentLevel, nextLevel } = await ask(STATUS);
      const isKnown = currentLevel === 'aal1' || currentLevel === 'aal2';
      if (!isKnown || (nextLevel !== 'aal1' && nextLevel !== 'aal2'))
        throw new Unavailable();
      return currentLevel === 'aal1' && nextLevel === 'aal2';
    } catch (error) {
      if (error instanceof StepLeft) return true;
      throw error;
    }
  };

  const next = async (): Promise<Answer> => {
    if (!(await isLeft())) {
      isOver = true;
      return { step: 'complete' };
    }
    isSecond = true;
    return { step: 'factor' };
  };

  const primary = async (given: unknown): Promise<Answer> => {
    if (isSecond || !isRecord(given)) throw new Refused();
    const { password } = given;
    const email = asEmail(given.identifier);
    if (
      !email ||
      typeof password !== 'string' ||
      !password ||
      password.length > 4096
    )
      throw new Refused();
    const captchaToken = await check();
    lifetime.throwIfAborted();
    if (captchaToken === false) return { step: 'primary' };
    if (captchaToken === null) return { step: 'offline' };
    hasBegun = true;
    const { success } = await ask(LOGIN, {
      ...{ email, password, captchaToken },
      ...{ client: 'web', locale: language },
    }).catch((error: unknown) => {
      // The website said no, so there is nothing to sign out.
      if (error instanceof Refused || error instanceof Wait) hasBegun = false;
      throw error;
    });
    if (success !== true) throw new Refused();
    return next();
  };

  const start = async (given: unknown): Promise<Answer> => {
    if (hasBegun || !isRecord(given)) throw new Refused();
    const { attempt } = await ask(START, { action: 'begin', ...given });
    if (typeof attempt !== 'string' || !/^[\w-]{43}$/.test(attempt))
      throw new Unavailable();
    return { step: 'started', attempt };
  };

  const exchange = async (given: unknown): Promise<Answer> => {
    if (hasBegun || !isRecord(given)) throw new Refused();
    hasBegun = true;
    const { success } = await ask(EXCHANGE, given);
    if (success !== true) throw new Unavailable();
    return next();
  };

  const second = async (code: unknown): Promise<Answer> => {
    if (!isSecond || typeof code !== 'string' || !/^\d{6}$/.test(code))
      throw new Refused();
    const { status } = await ask(CODE, { code });
    if (status !== 'complete') throw new Unavailable();
    // It said complete, so another code would not help.
    if (await isLeft()) throw new Over();
    isOver = true;
    return { step: 'complete' };
  };

  const run = async (action: unknown, given: unknown): Promise<Answer> => {
    try {
      if (action === 'primary') return await primary(given);
      if (action === 'factor') return await second(given);
      if (action === 'start') return await start(given);
      if (action === 'exchange') return await exchange(given);
      return { step: 'refused' };
    } catch (error) {
      if (error instanceof Wait)
        return { step: 'wait', seconds: error.seconds };
      // Also after a right code: this account wants a fresh sign-in.
      if (error instanceof StepLeft || error instanceof Over)
        return { step: 'again' };
      if (error instanceof Refused) return { step: 'refused' };
      if (error instanceof Unavailable) return { step: 'unavailable' };
      return { step: 'offline' };
    } finally {
      isBusy = false;
    }
  };

  return {
    async submit(action: unknown, given: unknown): Promise<Answer> {
      if (lifetime.aborted || isBusy || isOver) return { step: 'refused' };
      isBusy = true;
      const answer = run(action, given);
      last = answer;
      return answer;
    },
    /** Once, and only for this session. The store has to stay until then. */
    async end(): Promise<void> {
      isOver = true;
      await last;
      if (!hasBegun) return;
      hasBegun = false;
      await request(APP_ORIGIN + SIGN_OUT, {
        method: 'POST',
        headers: FROM_APP,
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(LIMIT_MS),
      });
    },
  };
}
