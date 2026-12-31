import { dirname, join } from 'node:path';
import type { BaseWindow } from 'electron';
import type { NotSaved } from '../../shared/val/actions.ts';
import type { ValService } from './actions.ts';
import type { ValEnrollment } from './enroll.ts';
import { mark } from './approval.ts';
import { keptModels } from './kept-models.ts';
import { modelsOf, valSlot, type Encryption } from './slot.ts';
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
  encryption: Encryption;
  prepare(folder: string): Promise<boolean>;
  allowed(): boolean;
  admit(): Promise<boolean>;
  enter(
    parent: BaseWindow,
    signal: AbortSignal,
    /** The window says that it is saving until then. */
    until: Promise<unknown>
  ): Promise<Buffer | null>;
  localPath?: string;
  /** The profile has changed by itself: a session ended, or a change took too long. */
  moved?: (profile: ValProfile) => void;
};

/** The log names the step and nothing of the key. */
function notSaved(why: NotSaved): NotSaved {
  console.warn(`[Val] The key was not saved: ${why}`);
  return why;
}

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
    keptModels(session) {
      const target = targetFor(person);
      if (!target || session !== active || !session.current()) return null;
      return keptModels(modelsOf(target.path)).read(target.slot.seal());
    },
    keepModels(session, ids) {
      const target = targetFor(person);
      if (!target || session !== active || !session.current()) return;
      keptModels(modelsOf(target.path)).write(target.slot.seal(), ids);
    },
    async enrollNative({ parent, current, signal, replace }) {
      const target = targetFor(person);
      if (!target || !current()) return notSaved('save-changed');
      const own = new AbortController();
      sheet = own;
      const saving = Promise.withResolvers<void>();
      let failed: NotSaved | undefined;
      // Both take a moment, so they run while the person types. A no closes the
      // window at once, and without both of them nothing is saved.
      const needs = async (step: Promise<boolean>, why: NotSaved) => {
        if (await step.catch(() => false)) return true;
        failed ??= why;
        own.abort();
        return false;
      };
      const isAdmitted = needs(options.admit(), 'save-engine');
      const isOutside = needs(
        options.prepare(dirname(target.path)),
        'save-backups'
      );
      try {
        const key = await options
          .enter(parent, AbortSignal.any([signal, own.signal]), saving.promise)
          .finally(() => {
            if (sheet === own) sheet = undefined;
          });
        if (!key) return failed ? notSaved(failed) : 'cancelled';
        try {
          if (!(await isAdmitted) || !(await isOutside))
            return notSaved(failed ?? 'save-engine');
          if (!current()) return notSaved('save-changed');
          // Once more: the app's files may have changed while somebody typed.
          if (!(await options.admit())) return notSaved('save-engine');
          if (!current()) return notSaved('save-changed');
          const before = target.slot.seal();
          if (await target.slot.save(target.id, key, current, replace))
            return 'saved';
          // Written, but not confirmed. Only the next look can tell.
          if (target.slot.exists() && target.slot.seal() !== before)
            return 'unknown';
          return notSaved(current() ? 'save-keychain' : 'save-changed');
        } finally {
          key.fill(0);
        }
      } finally {
        saving.resolve();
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
