import {
  clearAccountSwitchSession,
  createAccountSwitchAuth,
  endSessions,
  type SessionTokens,
} from '@tuturuuu/supabase/next/server';
import { decryptSession, resolveMultiAccountSecret } from './crypto';
import { getPrivateDb, readVerifiedDevice } from './device-store';
import {
  clearDeviceCookie,
  getDeviceCredentialCandidates,
  hasPresentedDeviceCookie,
} from './device-cookies';
import type { WebAccountMutationResponse } from './types';

/** What the deleted devices held. `complete` is false when a copy was unreadable. */
type SavedSessions = { complete: boolean; sessions: SessionTokens[] };

async function readSavedSessions(
  db: Awaited<ReturnType<typeof getPrivateDb>>,
  deviceId: string,
  saved: SavedSessions
) {
  const { data, error } = await db
    .from('web_account_sessions')
    .select('user_id, session_ciphertext')
    .eq('device_id', deviceId);
  if (error) saved.complete = false;
  for (const row of data ?? []) {
    const session = decryptSession(row.session_ciphertext, row.user_id);
    if (session) saved.sessions.push(session);
    else saved.complete = false;
  }
}

async function deletePresentedDevices(request: Request, saved: SavedSessions) {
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
      // Deleting the device deletes the saved sessions with it.
      await readSavedSessions(db, credential.deviceId, saved);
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
  const saved: SavedSessions = { complete: true, sessions: [] };
  let current: SessionTokens | null = null;
  try {
    const auth = await createAccountSwitchAuth(request);
    const browser = await auth.readSessionToEnd();
    current = browser.session;
    if (browser.unreadable) saved.complete = false;
  } catch {
    // The rest of the sign-out must still run.
    saved.complete = false;
  }
  // The provider client reads the current cookies to record the ended session.
  const remote = await Promise.allSettled([
    signOut(request),
    deletePresentedDevices(request, saved),
  ]);
  // Also after a failure: a retry no longer finds what was already deleted.
  const ended = await endSessions([
    ...(current ? [current] : []),
    ...saved.sessions,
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
    ...(ended && saved.complete ? {} : { revocationUnconfirmed: true }),
  };
}
