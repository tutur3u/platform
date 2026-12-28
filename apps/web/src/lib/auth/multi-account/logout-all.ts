import { clearAccountSwitchSession } from '@tuturuuu/supabase/next/server';
import { clearDeviceCookie } from './device-cookies';
import type { WebAccountMutationResponse } from './types';

export async function completeLogoutAll(
  request: Request,
  signOut: (request: Request) => Promise<void>,
  deleteDevice: () => Promise<void>
): Promise<WebAccountMutationResponse> {
  // The provider client reads the current cookies to record the ended session.
  const remote = await Promise.allSettled([signOut(request), deleteDevice()]);
  const local = await Promise.allSettled([
    clearAccountSwitchSession(request),
    // A failed device lookup or deletion needs the original credential on retry.
    remote[1].status === 'fulfilled' && clearDeviceCookie(request),
  ]);
  if ([...remote, ...local].some((result) => result.status === 'rejected')) {
    throw new Error('Account logout incomplete');
  }
  return {
    accounts: [],
    activeAccountId: null,
    redirectTo: '/login',
    success: true,
  };
}
