import { randomUUID } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { KnownAnswer } from '../known-answer.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { agreementTable, readAgreed, ValAgreement } from './agreement.ts';

import { mark, review, stored } from './approval.ts';

export type TrustedKeySession = {
  readonly keys: 'all';
  current(): boolean;
  readonly signal: AbortSignal;
  cancelVal(): void;
};

export type ProtectedVal = {
  /** Only the personal build supplies a main-process session. */
  session(): TrustedKeySession | null;
  settling?(): Promise<void> | undefined;
  hasKey(person: string): boolean;
  removeKey(person: string): Promise<boolean>;
};

/** Replace a decision that cannot be deleted, even on a signed-out launch. */
export function clearValDecision(
  path: string,
  remove: (file: string) => void = (file) => rmSync(file, { force: true })
) {
  try {
    remove(path);
  } catch {
    const next = path + '.' + randomUUID();
    writeFileSync(next, '{}', { mode: 0o600, flag: 'wx' });
    renameSync(next, path);
  }
}

export function startVal(
  path: string,
  changed: () => void,
  keys?: ProtectedVal
) {
  let disposed = false;
  let bound: TrustedKeySession | null = null;
  const invalidate = () => {
    const previous = bound;
    bound = null;
    previous?.signal.removeEventListener('abort', lost);
    previous?.cancelVal();
  };
  function lost() {
    bound = null;
    agreement.pause();
  }
  function available() {
    if (disposed || keys?.settling?.()) return false;
    const session = keys?.session();
    if (bound && bound !== session) agreement.pause();
    if (
      !session ||
      session.keys !== 'all' ||
      session.signal.aborted ||
      !session.current()
    ) {
      if (bound) agreement.pause();
      return false;
    }
    if (!bound) {
      bound = session;
      session.signal.addEventListener('abort', lost, { once: true });
    }
    return true;
  }
  const agreement = new ValAgreement({
    known: new KnownAnswer(path, readAgreed, clearValDecision),
    saved: (person) => stored(path, person),
    stop: invalidate,
    hasKey: (person) => keys?.hasKey(person) ?? false,
    removeKey: async (person) =>
      Boolean(keys && (await keys.removeKey(person)) && !keys.hasKey(person)),
    changed,
  });
  const calls = agreementTable(agreement);
  let person: string | null | undefined;
  const follow = (next: string | null | undefined) => {
    person = next;
    if (next === undefined) agreement.pause();
    else agreement.belongsTo(next);
  };
  const mayUse = () =>
    Boolean(person && !isLocked() && available() && agreement.isOn);
  const unsubscribe = onLockNews(() => {
    if (isLocked()) agreement.pause();
  });
  const table: OwnTable = {
    ...calls,
    run(name, value, current, page) {
      if (person === null && name === 'val.switch' && !isLocked() && current())
        return { ok: true, value: { is: 'signed-out' } };
      if (isLocked() || !person || !current() || !available())
        return { ok: false, why: 'not-allowed' };
      return calls.run(name, value, current, page);
    },
  };
  return {
    table,
    follow,
    settling: () => keys?.settling?.(),
    dispose() {
      disposed = true;
      unsubscribe();
      invalidate();
    },
    mayUse,
    context() {
      if (!person || !keys || isLocked() || !available() || !bound) return null;
      const state = agreement.state;
      if (state.is === 'signed-out') return null;
      return {
        session: bound,
        round: state.round,
        on: state.is === 'on',
        saved: keys.hasKey(person),
      };
    },
    async remove(round: number) {
      if (!keys || !person || isLocked() || !available()) return false;
      const state = agreement.state;
      if (state.is === 'signed-out' || state.round !== round) return false;
      const owner = person;
      agreement.pause();
      return (await keys.removeKey(owner)) && !keys.hasKey(owner);
    },
    async approve(
      action: Parameters<typeof review>[0],
      generation: number,
      current: () => boolean
    ) {
      if (!person || !mayUse() || !current()) return null;
      const owner = mark(person);
      const session = bound;
      const saved = stored(path, person);
      if (!saved) return null;
      const snapshot = Object.freeze({ ...action });
      const valid = () =>
        mayUse() &&
        bound === session &&
        current() &&
        person !== null &&
        person !== undefined &&
        mark(person) === owner &&
        stored(path, person)?.at === saved.at;
      const consume = review(snapshot, valid);
      if (!valid()) return null;
      return Object.freeze({
        owner,
        generation,
        version: saved.version,
        acceptedAt: saved.at,
        consume,
      });
    },
  };
}
