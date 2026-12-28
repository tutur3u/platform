import {
  clearAccountSwitchSession,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { revokeCurrentUserSignOutCredentials } from '../sign-out-credentials';
import { clearDeviceCookie } from './device-cookies';

async function signOutCurrentSession(request: Request) {
  const supabase = await createClient(request);
  let revocationFailed = false;
  await revokeCurrentUserSignOutCredentials(supabase).catch(() => {
    revocationFailed = true;
  });
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error || revocationFailed) throw new Error('Sign-out failed');
}

export async function completeLogoutAll(
  request: Request,
  deleteDevice: () => Promise<void>
) {
  // The provider client reads the current cookies to record the ended session.
  const remote = await Promise.allSettled([
    signOutCurrentSession(request),
    deleteDevice(),
  ]);
  const local = await Promise.allSettled([
    clearAccountSwitchSession(request),
    // A failed device lookup or deletion needs the original credential on retry.
    remote[1].status === 'fulfilled' && clearDeviceCookie(request),
  ]);
  if ([...remote, ...local].some((result) => result.status === 'rejected')) {
    throw new Error('Account logout incomplete');
  }
}
