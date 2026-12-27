import { session } from 'electron';
import type { AskPerson } from '../account-person.ts';
import { LEFT_MS } from '../account-renewal.ts';
import { accountTurns } from '../account-turns.ts';
import { readAccountAt } from '../account-web.ts';
import { SESSION_PARTITION, START_URL } from '../config.ts';
import { identityOf, signInLastsMs } from '../identity.ts';

/** All that the menu ever asks the website. Both only read. */
export const PROFILE_AT = '/api/v1/users/me/profile';
export const UNREAD_AT = '/api/v1/notifications/unread-count';

/** What the website said, for the person who was signed in all the time. */
export type Answers = { person: string; about: unknown; count: unknown };
export type ReadAnswers = (stop: AbortSignal) => Promise<Answers | null>;

/** Null: it was not asked, or the answer is no longer for this person. */
export function readerOf(isOffline: () => boolean): ReadAnswers {
  const web = session.fromPartition(SESSION_PARTITION);
  const read = () => web.cookies.get({ url: START_URL });
  const person: AskPerson = async () => identityOf(await read());
  const inTurn = accountTurns(
    { person, isOffline },
    { most: 20, within: 60_000 }
  );
  return async (stop) => {
    const ask = (path: `/api/${string}`) =>
      readAccountAt(web, path, stop).catch(() => null);
    const done = await inTurn(
      () => !stop.aborted,
      async () => {
        if (signInLastsMs(await read()) <= LEFT_MS || stop.aborted) return null;
        const [about, count] = await Promise.all([
          ask(PROFILE_AT),
          ask(UNREAD_AT),
        ]);
        return { about, count };
      }
    );
    return done && { person: done.person, ...done.answer };
  };
}
