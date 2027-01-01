import type { BaseWindow } from 'electron';
import type { NotSaved } from '../../shared/val/actions.ts';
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
    /** The new key takes the place of the saved one. */
    replace?: boolean;
  }): Promise<'saved' | 'cancelled' | 'unknown' | NotSaved>;
};

export function enrollment(
  window: () => BaseWindow | null,
  vault: ValEnrollment
): ValService['enroll'] {
  return (session, current, route, replace) =>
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
        ...(replace && { replace }),
      });
      // After handover neither revocation nor a lost acknowledgement proves absence.
      if (result !== 'saved') return result;
      if (signal.aborted || !session.current() || !vault.keychainOnly(session))
        return 'unknown';
      return 'saved';
    }, 'unknown');
}
