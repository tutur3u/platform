import { createHash, randomBytes } from 'node:crypto';
import { app } from 'electron';
import { APP_ORIGIN } from '../config.ts';
import { gateFetch } from '../offline/gate.ts';
import { CHANNEL } from '../../shared/news/entries.ts';
import type { loginAttempt } from './attempt.ts';
import { openReturn } from './listener.ts';

/** The buttons that the form has. The website says which of them it offers. */
const WAYS = ['google', 'apple', 'github', 'microsoft', 'passkey'] as const;
export type Way = (typeof WAYS)[number];

const PAGE = `${APP_ORIGIN}/native-integrity/desktop-sign-in`;
const OFFER = `${APP_ORIGIN}/api/v1/auth/desktop-sign-in/ways`;
const LONGEST = 2500;

/** What the website offers to this version in the browser. None on any doubt. */
export async function offeredWays(
  signal: AbortSignal,
  web: Parameters<typeof gateFetch>[0]
): Promise<Way[]> {
  try {
    const asks = new URLSearchParams({
      channel: CHANNEL,
      version: app.getVersion(),
    });
    const answer = await gateFetch(web, `${OFFER}?${asks}`, {
      ...{ credentials: 'omit', redirect: 'error', cache: 'no-store' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(LONGEST)]),
    });
    if (answer.status !== 200) return [];
    const { ways } = (await answer.json()) as { ways?: unknown };
    return Array.isArray(ways) ? WAYS.filter((way) => ways.includes(way)) : [];
  } catch {
    return [];
  }
}

const secret = () => randomBytes(32).toString('base64url');

/** The number that the page in the browser shows too. It is no secret. */
export function signInNumber(challenge: string): string {
  const first = createHash('sha256').update(challenge).digest().readUInt32BE(0);
  const digits = String(first % 1_000_000).padStart(6, '0');
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

/**
 * Begins a sign-in that goes on in the browser. The secrets of it stay here:
 * the browser gets an address that names the attempt and nothing else.
 */
export async function beginInBrowser(
  submit: ReturnType<typeof loginAttempt>['submit'],
  way: Way,
  language: 'en' | 'vi'
) {
  const [verifier, state] = [secret(), secret()];
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const back = await openReturn(state, language);
  const answer = await submit('start', {
    ...{ way, challenge, state, port: back.port },
    ...{ channel: CHANNEL, version: app.getVersion() },
  });
  if (answer.step !== 'started') {
    back.close();
    return answer;
  }
  const address = `${PAGE}?${new URLSearchParams({ attempt: answer.attempt })}`;
  return {
    step: 'waiting' as const,
    address,
    number: signInNumber(challenge),
    close: back.close,
    /** What to exchange for the sign-in, or null when it was closed. */
    given: back.code.then((code) => (code ? { code, state, verifier } : null)),
  };
}
