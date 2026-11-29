import { CLI_APP_REFRESH_TTL_SECONDS } from '@tuturuuu/auth/cli-session';
import { createPOST } from '@tuturuuu/auth/cross-app/server';
import { getCliAppSessionPolicy } from '@/lib/app-coordination/session-policy';
import { readCliSessionLabel } from '@/lib/cli-sessions/remote-token';
import { supabaseCliSessionStore } from '@/lib/cli-sessions/store';

export const POST = createPOST('platform', {
  registerCliSession: ({ refreshTtlSeconds, request, userId }) =>
    supabaseCliSessionStore.register({
      label: readCliSessionLabel(request),
      refreshTtlSeconds: refreshTtlSeconds ?? CLI_APP_REFRESH_TTL_SECONDS,
      userId,
    }),
  resolveCliSessionPolicy: getCliAppSessionPolicy,
  sessionKind: 'cli-app-session',
});
