import { dirname } from 'node:path';
import type { BaseWindow } from 'electron';
import type { ValService } from './actions.ts';
import type { ValEnrollment } from './enroll.ts';
import { mark } from './approval.ts';
import { valSlot, type Encryption } from './slot.ts';
import type { ProtectedVal, TrustedKeySession } from './start.ts';
import { exchangeVal } from './transport.ts';

export type PersonalOptions = {
  encryption: Encryption;
  prepare(folder: string): Promise<boolean>;
  allowed(): boolean;
  admit(): Promise<boolean>;
  enter(parent: BaseWindow, signal: AbortSignal): Promise<Buffer | null>;
};

export function personalVal(path: string, options: PersonalOptions) {
  const slot = valSlot(path, options.encryption);
  let person: string | null | undefined;
  let active: TrustedKeySession | null = null;
  let stopped = false;
  let expires = 0;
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
      active?.cancelVal();
      settle();
    }, 2000);
    deadline.unref();
  }
  const fresh = () => !!person && Date.now() < expires;
  function expire() {
    const remaining = expires - Date.now();
    if (remaining > 0) {
      timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
      timer.unref();
      return;
    }
    person = undefined;
    active?.cancelVal();
  }
  // An expired cookie can still name a person. Never open or delete on that hint.
  const follow = (next: string | null | undefined, until: number) => {
    clearTimeout(timer);
    const extendsSession =
      next === person &&
      fresh() &&
      Number.isSafeInteger(until) &&
      until > expires;
    if (!extendsSession) active?.cancelVal();
    settle();
    expires = Number.isSafeInteger(until) ? until : 0;
    person = next && Date.now() >= expires ? undefined : next;
    if (person) expire();
    if (!extendsSession && person && !slot.settle(person))
      console.warn('[Val] Key removal could not be confirmed');
    return person;
  };
  const session = () => {
    if (stopped || pending || !fresh()) return null;
    if (active?.current()) return active;
    const controller = new AbortController();
    const owner = person;
    const mine: TrustedKeySession = {
      keys: 'all',
      signal: controller.signal,
      current: () =>
        !pending &&
        !stopped &&
        fresh() &&
        owner === person &&
        active === mine &&
        !controller.signal.aborted,
      cancelVal: () => controller.abort(),
    };
    active = mine;
    return mine;
  };
  const api: ProtectedVal &
    ValEnrollment &
    Omit<ValService, 'confirm' | 'enroll'> = {
    session,
    settling: () => pending?.promise,
    hasKey: (owner) => owner === person && slot.exists(),
    removeKey: async (owner) =>
      !pending && fresh() && owner === person && slot.remove(),
    generation: slot.generation,
    permitted: () => !!person && !stopped && options.allowed(),
    keychainOnly: (s) =>
      s === active && s.current() && options.encryption.isEncryptionAvailable(),
    async verify(session, signal) {
      if (!person || active !== session || !session.current() || signal.aborted)
        return false;
      const key = await slot.open(person);
      if (!key) return false;
      key.fill(0);
      return session.current() && !signal.aborted;
    },
    async readKeyStatus(s, signal) {
      return person && s === active && s.current() && !signal.aborted
        ? slot.state(person)
        : 'unknown';
    },
    async enrollNative({ parent, current, signal }) {
      const owner = person;
      if (!owner || !current() || !(await options.admit()) || !current())
        return 'failed';
      if (!(await options.prepare(dirname(path))) || !current())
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
        return (await slot.save(owner, key, current)) ? 'saved' : 'failed';
      } finally {
        key.fill(0);
      }
    },
    async exchange(action, proof, signal, progress) {
      const owner = person;
      const valid = () =>
        owner &&
        person === owner &&
        !signal.aborted &&
        options.allowed() &&
        slot.generation() === proof.generation &&
        active?.current();
      if (!owner || mark(owner) !== proof.owner || !valid())
        return { kind: 'not sent' };
      const key = await slot.open(owner);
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
