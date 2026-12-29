import { randomUUID } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { KnownAnswer } from '../known-answer.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { NOTICE_VERSION, type ValSwitch } from '../../shared/val/notice.ts';
import { readAgreed, ValAgreement } from './agreement.ts';
import { mark, review, stored } from './approval.ts';
import { EXPIRED, SIGNED_OUT_ID, type ValProfile } from './personal.ts';

export type TrustedKeySession = {
  readonly keys: 'all';
  current(): boolean;
  readonly signal: AbortSignal;
  cancelVal(): void;
};

export type ProtectedVal = {
  /** Only the builds in edition.ts supply a main-process session. */
  session(): TrustedKeySession | null;
  settling?(): Promise<void> | undefined;
  hasKey(person: string | null): boolean;
  removeKey(person: string | null): Promise<boolean>;
};

export type StartValOptions = {
  localPath?: string;
  /** This app takes no key, and Settings says so. */
  isKeyless?: true;
  onRetry?: () => void;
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

/** Exactly these fields, or null. */
function fields<Name extends string>(value: unknown, names: readonly Name[]) {
  if (typeof value !== 'object' || value === null) return null;
  if (
    Array.isArray(value) ||
    Object.keys(value).length !== names.length ||
    !names.every((name) => Object.hasOwn(value, name))
  )
    return null;
  return value as Record<Name, unknown>;
}

export function startVal(
  path: string,
  changed: () => void,
  keys?: ProtectedVal,
  options?: StartValOptions
) {
  const localPath =
    options?.localPath ?? join(dirname(path), 'val-signed-out.json');
  let disposed = false;
  let bound: TrustedKeySession | null = null;
  let publicRound = 0;
  // string = signed-in account, null = signed-out local profile, undefined = unknown/paused
  let scope: string | null | undefined;

  const invalidate = () => {
    const previous = bound;
    bound = null;
    previous?.signal.removeEventListener('abort', lost);
    previous?.cancelVal();
  };
  const activeAgreement = () =>
    scope === null
      ? localAgreement
      : typeof scope === 'string'
        ? accountAgreement
        : null;
  const activeConsent = () =>
    scope === null
      ? { path: localPath, id: SIGNED_OUT_ID }
      : typeof scope === 'string'
        ? { path, id: scope }
        : null;
  /** Ends what is on screen or on its way. Neither agreement changes. */
  const pauseAll = () => {
    publicRound += 1;
    invalidate();
    changed();
  };
  function lost() {
    bound = null;
    pauseAll();
  }
  function available() {
    if (disposed || keys?.settling?.()) return false;
    const session = keys?.session();
    if (bound && bound !== session) pauseAll();
    if (
      !session ||
      session.keys !== 'all' ||
      session.signal.aborted ||
      !session.current()
    ) {
      if (bound) pauseAll();
      return false;
    }
    if (!bound) {
      bound = session;
      session.signal.addEventListener('abort', lost, { once: true });
    }
    return true;
  }
  const makeAgreement = (
    consentPath: string,
    ownerFor: (id: string) => string | null,
    isActive: () => boolean
  ) =>
    new ValAgreement({
      known: new KnownAnswer(consentPath, readAgreed, clearValDecision),
      saved: (id) => stored(consentPath, id),
      // The profile that is not in use may not stop the one that is.
      stop() {
        if (isActive()) invalidate();
      },
      hasKey: (id) => keys?.hasKey(ownerFor(id)) ?? false,
      removeKey: async (id) => {
        const owner = ownerFor(id);
        return Boolean(
          keys && (await keys.removeKey(owner)) && !keys.hasKey(owner)
        );
      },
      changed() {
        if (!isActive()) return;
        publicRound += 1;
        changed();
      },
    });
  const accountAgreement = makeAgreement(
    path,
    (id) => id,
    () => typeof scope === 'string'
  );
  const localAgreement = makeAgreement(
    localPath,
    () => null,
    () => scope === null
  );

  const publicState = (): ValSwitch => {
    if (scope === undefined) return { is: 'unavailable' };
    const agreement = activeAgreement();
    if (!agreement || !available()) return { is: 'unavailable' };
    const keyless = options?.isKeyless && { isKeyless: true as const };
    return agreement.isOn
      ? {
          is: 'on',
          round: publicRound,
          hasKey: keys?.hasKey(scope) ?? false,
          ...keyless,
        }
      : {
          is: 'off',
          round: publicRound,
          version: NOTICE_VERSION,
          ...keyless,
        };
  };

  /** True if another profile is in use now, so that nothing on screen counts. */
  const follow = (next: ValProfile): boolean => {
    const to = next === EXPIRED ? null : next;
    const isOther = to !== scope;
    scope = to;
    // Only a confirmed sign-out ends what the account accepted, also when its
    // session had ended before. An ended session alone leaves it for its return.
    if (next === null) accountAgreement.belongsTo(null);
    if (!isOther) return false;
    if (to === null) localAgreement.belongsTo(SIGNED_OUT_ID);
    else if (to !== undefined) accountAgreement.belongsTo(to);
    pauseAll();
    return true;
  };

  const mayUse = () => {
    const agreement = activeAgreement();
    return Boolean(agreement && !isLocked() && available() && agreement.isOn);
  };
  const unsubscribe = onLockNews(() => {
    if (isLocked()) pauseAll();
  });

  const table: OwnTable = {
    names: ['val.switch', 'val.accept', 'val.withdraw', 'val.retry'],
    afterClick: ['val.accept', 'val.withdraw', 'val.retry'],
    async run(name, value, current) {
      if (isLocked() || !current()) return { ok: false, why: 'not-allowed' };
      if (name === 'val.retry') {
        if (scope === undefined) options?.onRetry?.();
        return { ok: true, value: publicState() };
      }
      if (scope === undefined) {
        return name === 'val.switch'
          ? { ok: true, value: { is: 'unavailable' } }
          : { ok: false, why: 'not-allowed' };
      }
      if (!available()) return { ok: false, why: 'not-allowed' };
      const agreement = activeAgreement();
      if (!agreement) return { ok: false, why: 'not-allowed' };
      if (name === 'val.switch') return { ok: true, value: publicState() };
      const inner = agreement.state;
      if (inner.is === 'signed-out') return { ok: false, why: 'not-allowed' };
      if (name === 'val.accept') {
        const given = fields(value, ['round', 'version', 'agreed']);
        const ok =
          given?.agreed === true &&
          given.round === publicRound &&
          typeof given.version === 'string' &&
          agreement.accept(inner.round, given.version);
        return ok
          ? { ok: true, value: publicState() }
          : { ok: false, why: 'not-allowed' };
      }
      if (name !== 'val.withdraw') return { ok: false, why: 'not-allowed' };
      const given = fields(value, ['round', 'withKey']);
      if (given?.round !== publicRound || given.withKey !== true)
        return { ok: false, why: 'not-allowed' };
      const result = await agreement.withdraw(inner.round);
      return result === 'not-allowed'
        ? { ok: false, why: 'not-allowed' }
        : { ok: true, value: result };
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
      const agreement = activeAgreement();
      if (
        scope === undefined ||
        !agreement ||
        !keys ||
        isLocked() ||
        !available() ||
        !bound
      )
        return null;
      return {
        session: bound,
        round: publicRound,
        on: agreement.isOn,
        saved: keys.hasKey(scope),
      };
    },
    async remove(round: number) {
      const agreement = activeAgreement();
      if (
        scope === undefined ||
        !agreement ||
        !keys ||
        isLocked() ||
        !available()
      )
        return false;
      if (round !== publicRound) return false;
      const owner = scope;
      agreement.pause();
      return (await keys.removeKey(owner)) && !keys.hasKey(owner);
    },
    async approve(
      action: Parameters<typeof review>[0],
      generation: number,
      current: () => boolean
    ) {
      const consent = activeConsent();
      if (!consent || !mayUse() || !current()) return null;
      const expectedScope = scope;
      const owner = mark(consent.id);
      const session = bound;
      const saved = stored(consent.path, consent.id);
      if (!saved) return null;
      const snapshot = Object.freeze({ ...action });
      const valid = () =>
        mayUse() &&
        bound === session &&
        current() &&
        scope === expectedScope &&
        stored(consent.path, consent.id)?.at === saved.at;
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
