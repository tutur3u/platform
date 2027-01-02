import type { AccountStore } from './active-account.ts';
import { LIMIT_MS, type Web, type WebFor } from './account-web.ts';
import { identityOf, signInEndsAt, signInLastsMs } from './identity.ts';
import { gateFetch, isOn, OfflineRefusal } from './offline/gate.ts';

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
/** A page of the website, and the store it lives in. */
export type RenewingPage = { readonly store: object };
type Renewal = {
  readonly pages: Map<RenewingPage, Doing>;
  /** Ends with the one request that may renew the sign-in, if there is one. */
  renewing: Promise<void> | null;
};
/** Each store has its own: no account waits for the pages of another. */
const renewals = new WeakMap<object, Renewal>();
/** Of all stores, also of an account that has been left. */
const underWay = new Set<Promise<void>>();
/**
 * A request of the app itself that renews the sign-in or changes something.
 * Null: none is on its way at this moment, in any store. It never fails.
 */
export const unfinished = (): Promise<void> | null =>
  underWay.values().next().value ?? null;

function renewalIn(store: object): Renewal {
  const known = renewals.get(store);
  if (known) return known;
  const made: Renewal = { pages: new Map(), renewing: null };
  renewals.set(store, made);
  return made;
}

function change(page: RenewingPage, now: Partial<Doing>): void {
  const { pages } = renewalIn(page.store);
  const before = pages.get(page) ?? { loads: false, isSeen: false, until: 0 };
  const after = { ...before, ...now };
  if ((before.loads || before.isSeen) && !after.loads && !after.isSeen)
    after.until = Date.now() + AFTER_MS;
  pages.set(page, after);
}

/** True until the website has answered with the page, or the load is over. */
export const pageLoads = (page: RenewingPage, loads: boolean): void =>
  change(page, { loads });
export const pageSeen = (page: RenewingPage, isSeen: boolean): void =>
  change(page, { isSeen });
/** It has closed or crashed, and its requests with it. */
export const pageGone = (page: RenewingPage): void =>
  void renewalIn(page.store).pages.delete(page);

const somePage = ({ pages }: Renewal, is: (page: Doing) => boolean): boolean =>
  [...pages.values()].some(is);
const mayRenew = ({ loads, isSeen, until }: Doing): boolean =>
  loads || isSeen || Date.now() < until;

/**
 * Before the pages of the website close for good: near the end of the sign-in
 * one of them may be renewing it, and the next sign-in would be lost with the
 * page. It waits for that, but no longer than for any answer. A cookie that is
 * gone for a moment counts as such a renewal. One that doesn't say when it
 * ends, or nobody signed in, is nothing to wait for.
 */
export async function pagesRenewed(store: AccountStore): Promise<void> {
  const mine = renewalIn(store.key);
  const until = Date.now() + LIMIT_MS;
  let isNear = false;
  while (Date.now() < until && somePage(mine, mayRenew)) {
    const ends = signInEndsAt(await store.read());
    if (Number.isNaN(ends) ? !isNear : ends - Date.now() > LEFT_MS) return;
    isNear = true;
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
}

const isRead = (init?: RequestInit): boolean =>
  !init?.method || init.method === 'GET';
const either = (
  stop: AbortSignal | null | undefined,
  other: AbortSignal
): AbortSignal => (stop ? AbortSignal.any([stop, other]) : other);

/** Only the text of the answer ends when the account is left. */
async function sendWhole(
  { fetch, left }: AccountStore,
  ...[input, init]: Parameters<AccountStore['fetch']>
): Promise<Response> {
  const end = new AbortController();
  const signal = either(init?.signal, end.signal);
  const sent = gateFetch({ fetch }, input, { ...init, signal });
  const answered = () => {
    underWay.delete(request);
  };
  const request = sent.then(answered, answered);
  underWay.add(request);
  const answer = await sent;
  // The cookies in it are stored by now, in the store that they belong to.
  const leave = () => end.abort(left.reason);
  if (left.aborted) {
    leave();
    left.throwIfAborted();
  }
  left.addEventListener('abort', leave, { once: true });
  return answer;
}

/**
 * The website, asked with the sign-in of the person. Near the end of a sign-in
 * the answer brings the next one, so only one side may ask then. A request
 * waits for the pages that may renew it. If they don't, or if there are none,
 * one request goes alone, and the others wait for it. A page can still begin
 * while that one is on its way: nothing here can hold it back.
 *
 * The store is taken when the access is given. So a request that has waited
 * still leaves with the cookies it was checked with, and none leaves later on,
 * even if the same account is active again by then. When another account
 * becomes the active one, what only reads is stopped. What changes something,
 * or may renew the sign-in, is left alone until the website answers: that
 * answer holds the next sign-in of the account that was left, which would be
 * signed out without it. Nobody gets what else is in the answer.
 */
export function accountWeb(
  account: { store(): AccountStore },
  isOffline: () => boolean
): WebFor {
  return (person, isCurrent, mayRenewIt = true) => {
    const web = account.store();
    const { left } = web;
    const mine = renewalIn(web.key);
    const fetch: Web['fetch'] = async (input, init) => {
      const stop = init?.signal;
      let until = 0;
      for (;;) {
        const cookies = await web.read();
        stop?.throwIfAborted();
        left.throwIfAborted();
        // Said at once, and not only after a wait for the pages.
        if (isOn()) throw new OfflineRefusal();
        // From here to the request nothing waits, so all of this still holds.
        const now = identityOf(cookies)?.person;
        if ((now && now !== person) || !isCurrent() || isOffline())
          throw new Error('This request is no longer wanted');
        if (now && signInLastsMs(cookies) > LEFT_MS)
          return isRead(init)
            ? gateFetch(web, input, { ...init, signal: either(stop, left) })
            : sendWhole(web, input, init);
        if (!mayRenewIt) throw new Error('This request must not renew it');
        const isLate = until > 0 && Date.now() >= until;
        // A renewal takes the cookie away for a moment. If it doesn't come
        // back, nobody is signed in, and nothing is sent for nobody.
        if (isLate && (!now || somePage(mine, ({ loads }) => loads)))
          throw new Error('The sign-in is about to run out');
        if (!now || (!isLate && somePage(mine, mayRenew))) {
          until ||= Date.now() + PAGES_MS;
          await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
        } else if (mine.renewing) await mine.renewing;
        else {
          const answer = sendWhole(web, input, init);
          const end = () => void (mine.renewing = null);
          mine.renewing = answer.then(end, end);
          return answer;
        }
      }
    };
    return { fetch };
  };
}
