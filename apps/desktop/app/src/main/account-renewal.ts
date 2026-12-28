import { LIMIT_MS, type WebFor } from './account-web.ts';
import { START_URL } from './config.ts';
import { identityOf, signInLastsMs } from './identity.ts';

/**
 * The website renews a sign-in that ends within 90 seconds: `EXPIRY_MARGIN_MS`
 * of @supabase/auth-js 2.117.1. An open page may do so at the same moment, so
 * it is left to the pages. A question that arrives there at the end of its own
 * limit is still earlier, even if the clock of this Mac is 20 seconds slow.
 */
const RENEWED_MS = 90_000;
const CLOCK_MS = 20_000;
export const LEFT_MS = RENEWED_MS + LIMIT_MS + CLOCK_MS;

/** How often a request looks whether a page has renewed the sign-in. */
const LOOK_MS = 500;
/** A page has this long. The request then still has half of its own limit. */
const PAGES_MS = 5_000;
/** What a page has asked may be answered this long after it is out of sight. */
const AFTER_MS = 3_000;

/**
 * The pages of the website that may renew the sign-in by themselves: each asks
 * for it while it loads, and the one in sight also later on.
 */
type Doing = { loads: boolean; isSeen: boolean; until: number };
const pages = new Map<object, Doing>();

function change(page: object, now: Partial<Doing>): void {
  const before = pages.get(page) ?? { loads: false, isSeen: false, until: 0 };
  const after = { ...before, ...now };
  if ((before.loads || before.isSeen) && !after.loads && !after.isSeen)
    after.until = Date.now() + AFTER_MS;
  pages.set(page, after);
}

/** True until the website has answered with the page, or the load is over. */
export const pageLoads = (page: object, loads: boolean): void =>
  change(page, { loads });
export const pageSeen = (page: object, isSeen: boolean): void =>
  change(page, { isSeen });
/** It has closed or crashed, and its requests with it. */
export const pageGone = (page: object): void => void pages.delete(page);

const somePage = (is: (page: Doing) => boolean): boolean =>
  [...pages.values()].some(is);
const mayRenew = ({ loads, isSeen, until }: Doing): boolean =>
  loads || isSeen || Date.now() < until;

/** Ends with the one request that may renew the sign-in, while there is one. */
let renewing: Promise<void> | null = null;

/**
 * The website, asked with the sign-in of the person. Near the end of a sign-in
 * the answer brings the next one, so only one side may ask then. A request
 * waits for the pages that may renew it. If they don't, or if there are none,
 * one request goes alone, and the others wait for it. A page can still begin
 * while that one is on its way: nothing here can hold it back.
 */
export function accountWeb(
  web: Pick<Electron.Session, 'fetch' | 'cookies'>,
  isOffline: () => boolean
): WebFor {
  return (person, isCurrent, mayRenewIt = true) => ({
    async fetch(input, init) {
      const stop = init?.signal;
      let until = 0;
      for (;;) {
        const cookies = await web.cookies.get({ url: START_URL });
        stop?.throwIfAborted();
        // From here to the request nothing waits, so all of this still holds.
        const now = identityOf(cookies)?.person;
        if ((now && now !== person) || !isCurrent() || isOffline())
          throw new Error('This request is no longer wanted');
        if (now && signInLastsMs(cookies) > LEFT_MS)
          return web.fetch(input, init);
        if (!mayRenewIt) throw new Error('This request must not renew it');
        const isLate = until > 0 && Date.now() >= until;
        // A renewal takes the cookie away for a moment. If it doesn't come
        // back, nobody is signed in, and nothing is sent for nobody.
        if (isLate && (!now || somePage(({ loads }) => loads)))
          throw new Error('The sign-in is about to run out');
        if (!now || (!isLate && somePage(mayRenew))) {
          until ||= Date.now() + PAGES_MS;
          await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
        } else if (renewing) await renewing;
        else {
          const answer = web.fetch(input, init);
          const end = () => {
            renewing = null;
          };
          renewing = answer.then(end, end);
          return answer;
        }
      }
    },
  });
}
