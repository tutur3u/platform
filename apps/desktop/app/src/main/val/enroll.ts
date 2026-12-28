import type { BaseWindow } from 'electron';
import { whileOpen } from '../lock/state.ts';
import type { ValService } from './actions.ts';
import type { TrustedKeySession } from './start.ts';

/** Main owns entry and encrypted storage. Only status returns. */
export type ValEnrollment = {
  keychainOnly(session: TrustedKeySession): boolean;
  enrollNative(options: {
    parent: BaseWindow;
    session: TrustedKeySession;
    destination: 'val.rmit.edu.au';
    signal: AbortSignal;
    current: () => boolean;
  }): Promise<'saved' | 'cancelled' | 'failed' | 'unknown'>;
};

export function enrollment(
  window: () => BaseWindow | null,
  vault: ValEnrollment
): ValService['enroll'] {
  return (session, current, route) =>
    whileOpen<Awaited<ReturnType<ValService['enroll']>>>(async (lock) => {
      const parent = window();
      const signal = AbortSignal.any([lock, session.signal, route]);
      const allowed = () =>
        !signal.aborted &&
        session.current() &&
        current() &&
        vault.keychainOnly(session);
      if (!parent || !allowed()) return 'cancelled';
      const result = await vault.enrollNative({
        parent,
        session,
        destination: 'val.rmit.edu.au',
        signal,
        current: allowed,
      });
      // After handover neither revocation nor a lost acknowledgement proves absence.
      if (result === 'cancelled' || result === 'failed') return result;
      if (
        result !== 'saved' ||
        signal.aborted ||
        !session.current() ||
        !vault.keychainOnly(session)
      )
        return 'unknown';
      return 'saved';
    }, 'unknown');
}
