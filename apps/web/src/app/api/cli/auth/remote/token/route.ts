import { handleRemoteTokenMint } from '@/lib/cli-sessions/remote-login-handlers';
import { supabaseCliSessionStore } from '@/lib/cli-sessions/store';
import { getCliAppSessionPolicy } from '@/lib/app-coordination/session-policy';

/** `ttr login remote`: mints a single-use, host-bound login token. */
export async function POST(request: Request) {
  return handleRemoteTokenMint(request, {
    resolvePolicy: getCliAppSessionPolicy,
    store: supabaseCliSessionStore,
  });
}
