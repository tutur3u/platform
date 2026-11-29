import { handleRemoteTokenExchange } from '@/lib/cli-sessions/remote-login-handlers';
import { supabaseCliSessionStore } from '@/lib/cli-sessions/store';
import { getCliAppSessionPolicy } from '@/lib/app-coordination/session-policy';

/** `ttr login --token -` on the remote host: one exchange per token. */
export async function POST(request: Request) {
  return handleRemoteTokenExchange(request, {
    resolvePolicy: getCliAppSessionPolicy,
    store: supabaseCliSessionStore,
  });
}
