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

export type PersonalOptions = {
  encryption: Encryption;
  prepare(folder: string): Promise<boolean>;
  allowed(): boolean;
  admit(): Promise<boolean>;
  enter(parent: BaseWindow, signal: AbortSignal): Promise<Buffer | null>;
  localPath?: string;
  onExpired?: () => void;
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
  function expire() {
    if (typeof person !== 'string') return;
    const remaining = expires - Date.now();
    if (remaining > 0) {
      timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
      timer.unref();
      return;
    }
    person = null;
    expires = 0;
    profileRev++;
    active?.cancelVal();
    options.onExpired?.();
  }
  // Known signed-out or expired sessions use the isolated signed-out profile.
  // Only unknown states (read errors or mid-change) pause Val.
  const follow = (next: string | null | undefined, until: number) => {
    clearTimeout(timer);
    if (next === undefined) {
      if (person !== undefined) {
        profileRev++;
        active?.cancelVal();
      }
      settle();
      expires = 0;
      person = undefined;
      return undefined;
    }
    const isExpired =
      typeof next === 'string' &&
      (!Number.isSafeInteger(until) || Date.now() >= until);
    if (next === null || isExpired) {
      const sameLocal = person === null;
      if (!sameLocal) {
        profileRev++;
        active?.cancelVal();
      }
      settle();
      expires = 0;
      person = null;
      return null;
    }
    const extendsSession =
      next === person &&
      typeof person === 'string' &&
      Date.now() < expires &&
      Number.isSafeInteger(until) &&
      until > expires;
    if (!extendsSession) {
      profileRev++;
      active?.cancelVal();
    }
    settle();
    expires = until;
    person = next;
    expire();
    if (!extendsSession && !accountSlot.settle(next))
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
      if (!target || active !== session || !session.current() || signal.aborted)
        return false;
      const key = await target.slot.open(target.id);
      if (!key) return false;
      key.fill(0);
      return session.current() && !signal.aborted;
    },
    async readKeyStatus(s, signal) {
      const target = targetFor(person);
      return target && s === active && s.current() && !signal.aborted
        ? target.slot.state(target.id)
        : 'unknown';
    },
    async enrollNative({ parent, current, signal }) {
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
