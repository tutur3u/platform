import { dirname, join } from 'node:path';
import type { BaseWindow } from 'electron';
import type { ValService } from './actions.ts';
import type { ValEnrollment } from './enroll.ts';
import { mark } from './approval.ts';
import { valSlot, type Encryption } from './slot.ts';
import type { ProtectedVal, TrustedKeySession } from './start.ts';
import { exchangeVal } from './transport.ts';

/** Internal owner tag for the signed-out profile; stored in its own file. */
export const SIGNED_OUT_ID = 'val-signed-out-local';

/**
 * The session of an account has ended, but nobody has signed out. The
 * signed-out profile is used, and what the account accepted stays for its return.
 */
export const EXPIRED = Symbol('expired');

/** An account, nobody, an ended session, or undefined while nobody can tell. */
export type ValProfile = string | null | typeof EXPIRED | undefined;

export type PersonalOptions = {
  /** This app takes no key and sends nothing. The agreement still works. */
  isKeyless?: true;
  encryption: Encryption;
  prepare(folder: string): Promise<boolean>;
  allowed(): boolean;
  admit(): Promise<boolean>;
  enter(parent: BaseWindow, signal: AbortSignal): Promise<Buffer | null>;
  localPath?: string;
  /** The profile has changed by itself: a session ended, or a change took too long. */
  moved?: (profile: ValProfile) => void;
};

export function personalVal(path: string, options: PersonalOptions) {
  const localPath = options.localPath ?? join(dirname(path), 'local.key');
  const accountSlot = valSlot(path, options.encryption);
  const localSlot = valSlot(localPath, options.encryption);
  // string = valid account, null = signed-out local profile, undefined = unknown/paused
  let person: string | null | undefined;
  let active: TrustedKeySession | null = null;
  let stopped = false;
  let expires = 0;
  let profileRev = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: PromiseWithResolvers<void> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let sheet: AbortController | undefined;
  function settle() {
    clearTimeout(deadline);
    pending?.resolve();
    pending = undefined;
  }
  // Cookie writes arrive in pieces. Block access while the watcher settles them.
  function changing() {
    if (pending || stopped) return;
    pending = Promise.withResolvers<void>();
    sheet?.abort();
    deadline = setTimeout(() => {
      person = undefined;
      profileRev++;
      active?.cancelVal();
      settle();
      options.moved?.(undefined);
    }, 2000);
    deadline.unref();
  }
  const usable = () =>
    person === null || (typeof person === 'string' && Date.now() < expires);
  const targetFor = (owner: string | null | undefined) => {
    if (owner === undefined) return null;
    if (owner === null)
      return { slot: localSlot, id: SIGNED_OUT_ID, path: localPath };
    return { slot: accountSlot, id: owner, path };
  };
  function wait(now: number) {
    // A long timer can come late after sleep or a changed clock, so look again
    // each minute. Until then an ended session counts for nobody.
    timer = setTimeout(expire, Math.min(expires - now, 60_000));
    timer.unref();
  }
  function expire() {
    // While the sign-in changes, the settled answer decides instead.
    if (typeof person !== 'string' || pending) return;
    const now = Date.now();
    if (now < expires) return wait(now);
    person = null;
    expires = 0;
    profileRev++;
    active?.cancelVal();
    options.moved?.(EXPIRED);
  }
  // A known end of the session leads to the signed-out profile. An unknown
  // person or end pauses Val, and neither opens nor deletes anything.
  const follow = (
    next: string | null | undefined,
    until: number
  ): ValProfile => {
    clearTimeout(timer);
    // One look at the clock decides. An end that comes during this call is left
    // to the timer, so the key and the agreement always change together.
    const now = Date.now();
    const isUnknown =
      next === undefined ||
      (typeof next === 'string' && !Number.isSafeInteger(until));
    if (isUnknown || next === null || now >= until) {
      const to = isUnknown ? undefined : null;
      if (person !== to) {
        profileRev++;
        active?.cancelVal();
      }
      settle();
      expires = 0;
      person = to;
      return isUnknown ? undefined : next === null ? null : EXPIRED;
    }
    const extendsSession =
      next === person &&
      typeof person === 'string' &&
      now < expires &&
      until > expires;
    if (!extendsSession) {
      profileRev++;
      active?.cancelVal();
    }
    settle();
    expires = until;
    person = next;
    wait(now);
    // To see whose key it is, the file would have to be read.
    if (!options.isKeyless && !extendsSession && !accountSlot.settle(next))
      console.warn('[Val] Key removal could not be confirmed');
    return next;
  };
  const session = () => {
    if (stopped || pending || !usable()) return null;
    if (active?.current()) return active;
    const controller = new AbortController();
    const owner = person;
    const mine: TrustedKeySession = {
      keys: 'all',
      signal: controller.signal,
      current: () =>
        !pending &&
        !stopped &&
        usable() &&
        owner === person &&
        active === mine &&
        !controller.signal.aborted,
      cancelVal: () => controller.abort(),
    };
    active = mine;
    return mine;
  };
  const generation = () => {
    const target = targetFor(person);
    return profileRev * 65536 + (target ? target.slot.generation() : 0);
  };
  const api: ProtectedVal &
    ValEnrollment &
    Omit<ValService, 'confirm' | 'enroll'> = {
    session,
    settling: () => pending?.promise,
    hasKey: (owner) => {
      if (owner !== person) return false;
      const target = targetFor(owner);
      return target ? target.slot.exists() : false;
    },
    removeKey: async (owner) => {
      if (pending || !usable() || owner !== person) return false;
      const target = targetFor(owner);
      return target ? target.slot.remove() : false;
    },
    generation,
    permitted: () => person !== undefined && !stopped && options.allowed(),
    keychainOnly: (s) =>
      s === active && s.current() && options.encryption.isEncryptionAvailable(),
    async verify(session, signal) {
      const target = targetFor(person);
      if (options.isKeyless) return false;
      if (!target || active !== session || !session.current() || signal.aborted)
        return false;
      const key = await target.slot.open(target.id);
      if (!key) return false;
      key.fill(0);
      return session.current() && !signal.aborted;
    },
    async readKeyStatus(s, signal) {
      const target = targetFor(person);
      if (options.isKeyless) return 'elsewhere';
      return target && s === active && s.current() && !signal.aborted
        ? target.slot.state(target.id)
        : 'unknown';
    },
    async enrollNative({ parent, current, signal }) {
      if (options.isKeyless) return 'failed';
      const owner = person;
      const target = targetFor(owner);
      if (!target || !current() || !(await options.admit()) || !current())
        return 'failed';
      if (!(await options.prepare(dirname(target.path))) || !current())
        return 'failed';
      sheet = new AbortController();
      const key = await options
        .enter(parent, AbortSignal.any([signal, sheet.signal]))
        .finally(() => {
          sheet = undefined;
        });
      if (!key) return 'cancelled';
      try {
        if (!current() || !(await options.admit()) || !current())
          return 'cancelled';
        return (await target.slot.save(target.id, key, current))
          ? 'saved'
          : 'failed';
      } finally {
        key.fill(0);
      }
    },
    async exchange(action, proof, signal, progress) {
      if (options.isKeyless) return { kind: 'not sent' };
      const owner = person;
      const target = targetFor(owner);
      const valid = () =>
        !!target &&
        person === owner &&
        !signal.aborted &&
        options.allowed() &&
        generation() === proof.generation &&
        active?.current();
      if (!target || mark(target.id) !== proof.owner || !valid())
        return { kind: 'not sent' };
      const key = await target.slot.open(target.id);
      if (!key) return { kind: 'key-error' };
      try {
        if (!valid() || !(await options.admit()) || !valid())
          return { kind: 'not sent' };
        return await exchangeVal(key, action, signal, progress, proof.consume);
      } finally {
        key.fill(0);
      }
    },
  };
  return {
    api,
    changing,
    follow,
    stop() {
      stopped = true;
      settle();
      clearTimeout(timer);
      active?.cancelVal();
    },
  };
}
