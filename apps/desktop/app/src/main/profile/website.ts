import type { AskPerson } from '../account-person.ts';
import { LEFT_MS } from '../account-renewal.ts';
import { accountTurns } from '../account-turns.ts';
import { readAccountAt } from '../account-web.ts';
import { account } from '../active-account.ts';
import { identityOf, signInLastsMs } from '../identity.ts';

/** All that the menu itself asks the website. It only reads. */
export const PROFILE_AT = '/api/v1/users/me/profile';

/** What the website said, for the person who was signed in all the time. */
export type Answers = { person: string; about: unknown };
/** `leaves` runs as the question leaves. */
export type ReadAnswers = (
  stop: AbortSignal,
  leaves: (() => void) | null
) => Promise<Answers | null>;

/** Null: it was not asked, or the answer is no longer for this person. */
export function readerOf(isOffline: () => boolean): ReadAnswers {
  const person: AskPerson = async () => identityOf(await account.read());
  const inTurn = accountTurns(
    { person, isOffline },
    { most: 20, within: 60_000 }
  );
  return async (stop, leaves) => {
    const web = account.store();
    const unwanted = AbortSignal.any([stop, web.left]);
    const done = await inTurn(
      () => !unwanted.aborted,
      async (mine) => {
        const cookies = await web.read();
        // It is asked in this store, so the person has to be the one in it.
        if (identityOf(cookies)?.person !== mine) return null;
        if (signInLastsMs(cookies) <= LEFT_MS) return null;
        // Offline mode may have come on while the cookies were read.
        if (unwanted.aborted || isOffline()) return null;
        leaves?.();
        return {
          about: await readAccountAt(web, PROFILE_AT, unwanted).catch(
            () => null
          ),
        };
      }
    );
    return done && { person: done.person, ...done.answer };
  };
}
