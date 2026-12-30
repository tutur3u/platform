import { clearAccountSwitchSession } from '@tuturuuu/supabase/next/server';
import { resolveMultiAccountSecret } from './crypto';
import { getPrivateDb, readVerifiedDevice } from './device-store';
import {
  clearDeviceCookie,
  getDeviceCredentialCandidates,
  hasPresentedDeviceCookie,
} from './device-cookies';
import type { WebAccountMutationResponse } from './types';

async function deletePresentedDevices(request: Request) {
  if (!resolveMultiAccountSecret()) {
    if (await hasPresentedDeviceCookie(request)) {
      throw new Error('Device verification unavailable');
    }
    return;
  }
  const credentials = await getDeviceCredentialCandidates(request);
  if (!credentials.length) return;

  const db = await getPrivateDb();
  let failed = false;
  // A stale cookie can still authorize a different device. Attempt each one
  // even if another lookup or deletion fails, retaining the cookies for retry.
  for (const credential of credentials) {
    try {
      const row = await readVerifiedDevice(db, credential, true);
      if (!row) continue;
      const { error } = await db
        .from('web_account_devices')
        .delete()
        .eq('id', credential.deviceId)
        .eq('secret_hash', row.secret_hash);
      if (error) failed = true;
    } catch {
      failed = true;
    }
  }
  if (failed) throw new Error('Device logout incomplete');
}

export async function completeLogoutAll(
  request: Request,
  signOut: (request: Request) => Promise<void>
): Promise<WebAccountMutationResponse> {
  // The provider client reads the current cookies to record the ended session.
  const remote = await Promise.allSettled([
    signOut(request),
    deletePresentedDevices(request),
  ]);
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
