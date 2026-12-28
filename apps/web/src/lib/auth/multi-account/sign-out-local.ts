import { createClient } from '@tuturuuu/supabase/next/server';
import { revokeCurrentUserSignOutCredentials } from '../sign-out-credentials';

// Once provider sign-out starts, even an exception may leave a changed browser session.
export async function signOutLocal(request: Request, onSignOut?: () => void) {
  const supabase = await createClient(request);
  await revokeCurrentUserSignOutCredentials(supabase);
  onSignOut?.();
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw new Error('Account sign-out incomplete');
}
