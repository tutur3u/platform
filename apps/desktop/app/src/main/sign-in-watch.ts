import {
  type CookieLike,
  type Identity,
  identityOf,
  isAuthCookie,
  signInLastsMs,
} from './identity.ts';

/** One sign-in change arrives as several cookie events. */
const SETTLE_MS = 100;
/** A renewal removes the cookie for a moment; look twice before believing it. */
const SIGNED_OUT_RECHECK_MS = 500;

export type SignInNews = {
  /** The sign-in is changing; nothing about it is certain. */
  onChanging(): void;
  onSettled(next: Identity | null | undefined, previous?: Identity): void;
};

type Options = SignInNews & {
  onExpiry?(until: number): void;
  read(): Promise<readonly CookieLike[]>;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

/** Follows who is signed in, from the change events of the sign-in cookie. */
export function watchSignIn({
  read,
  onChanging,
  onExpiry,
  onSettled,
  setTimer = setTimeout,
  clearTimer = (timer) => clearTimeout(timer as NodeJS.Timeout),
}: Options): {
  changed(cookie: Omit<CookieLike, 'value'>): void;
  retry(): void;
} {
  let known: Identity | undefined;
  let round = 0;
  let timer: unknown = null;

  const settle = async (mine: number, sure: boolean) => {
    const cookies = await read().catch(() => undefined);
    const next = cookies && identityOf(cookies);
    if (mine !== round) return;
    if (next === null && known && !sure) {
      timer = setTimer(() => void settle(mine, true), SIGNED_OUT_RECHECK_MS);
      return;
    }
    const previous = known;
    if (next !== undefined) known = next ?? undefined;
    if (onExpiry) {
      const now = Date.now();
      const left = next && cookies ? signInLastsMs(cookies, now) : 0;
      onExpiry(left > 0 ? now + left : 0);
    }
    onSettled(next, previous);
  };

  void settle(round, false);
  return {
    changed(cookie) {
      if (!isAuthCookie(cookie)) return;
      round += 1;
      const mine = round;
      onChanging();
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => void settle(mine, false), SETTLE_MS);
    },
    retry() {
      round += 1;
      const mine = round;
      onChanging();
      if (timer !== null) clearTimer(timer);
      void settle(mine, false);
    },
  };
}
