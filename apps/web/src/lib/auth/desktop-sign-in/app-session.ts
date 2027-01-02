import {
  createAdminClient,
  createClient,
  createDetachedClient,
} from '@tuturuuu/supabase/next/server';
import { isBrowserSessionId, isSignInSessionActive } from '../sign-in-handoff';
import { eligible } from './channels';
import type { ApprovedAttempt } from './code';
import { sendSignInNotice } from './notice';
import { noteMadeSession } from './store';

/** From a token that the sign-in service has just handed to this server. */
function sessionIdOf(accessToken: string) {
  const payload = accessToken.split('.')[1] ?? '';
  const claims: unknown = JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8')
  );
  const id = (claims as { session_id?: unknown } | null)?.session_id;
  return isBrowserSessionId(id) ? id : null;
}

/**
 * Gives the app a session of its own, in the cookies of this answer. It stands
 * in the person's list of devices and ends apart from the browser's. It has no
 * second factor yet: an account with an authenticator still has that step
 * before it, in the app. The person gets an email each time, and without one
 * nobody is signed in. False when the account may no longer sign in.
 */
export async function openAppSession(
  request: Request,
  { channel, locale, sessionId, userId }: ApprovedAttempt,
  address: string
): Promise<boolean> {
  // Signing out of the browser after the press takes the press back.
  if (!(await isSignInSessionActive({ sessionId, userId }))) return false;
  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin.auth.admin.getUserById(userId);
  const user = data?.user;
  if (error || !user?.email || user.id !== userId || !eligible(channel, user))
    return false;

  const link = await admin.auth.admin.generateLink({
    email: user.email,
    type: 'magiclink',
  });
  const tokenHash = link.data?.properties?.hashed_token;
  if (link.error || link.data.user?.id !== userId || !tokenHash)
    throw new Error('no link for the session');

  const own = createDetachedClient({
    userAgent: request.headers.get('user-agent'),
  });
  const made = await own.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'magiclink',
  });
  const session = made.data?.session;
  if (made.error || !session) throw new Error('no session');
  try {
    const id = sessionIdOf(session.access_token);
    if (session.user.id !== userId || !id) throw new Error('another session');
    // First the note: this session must never approve the next sign-in.
    await noteMadeSession(userId, id, address);
    await sendSignInNotice({
      channel,
      email: user.email,
      locale,
      userAgent: request.headers.get('user-agent') ?? '',
      userId,
    });
    const cookies = await createClient(request);
    const kept = await cookies.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    if (kept.error) throw new Error('session not kept');
    return true;
  } catch (failure) {
    await own.auth.signOut({ scope: 'local' }).catch(() => {});
    throw failure;
  }
}
