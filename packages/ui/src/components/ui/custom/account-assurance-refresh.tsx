'use client';

import { useQuery } from '@tanstack/react-query';
import { getCurrentUserProfile } from '@tuturuuu/internal-api/users';
import { usePathname } from 'next/navigation';
import { useWorkspaceActor } from '../../../hooks/use-workspace-visibility';

export const ACCOUNT_ASSURANCE_RECHECK_MS = 5 * 60_000;
const ACCOUNT_ASSURANCE_GC_MS = 30 * 60_000;

const LOCALE_SEGMENTS = new Set(['en', 'vi']);
const NON_WORKSPACE_SEGMENTS = new Set([
  'auth',
  'login',
  'logout',
  'verify-token',
]);

function deriveWorkspaceScope(pathname: string | null): string | null {
  if (!pathname) return null;
  const segments = pathname.split('/').filter(Boolean);
  const first =
    segments.length > 0 && LOCALE_SEGMENTS.has(segments[0]!)
      ? segments[1]
      : segments[0];
  if (!first || NON_WORKSPACE_SEGMENTS.has(first)) return null;
  return first;
}

function isUnauthenticatedError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 401 || status === 403;
}

export function accountAssuranceRefreshQueryKey(
  actorId?: string | null,
  workspaceScope?: string | null
) {
  return [
    'account-assurance-refresh',
    actorId ?? null,
    workspaceScope ?? null,
  ] as const;
}

/** Recheck on reconnect/resume without blocking optional accounts' cached UI.
 * The internal API routes MFA_REQUIRED through the server auth proxy. Offline
 * clients cannot discover a policy/recovery change until they reconnect.
 * Focus and reconnect always recheck; a route switch or remount within the
 * stale window reuses the scoped check instead of adding another profile read
 * to the users/me budget. Only the boolean outcome is cached, never the
 * profile, and cache keys are scoped by session actor and workspace.
 */
export function AccountAssuranceRefresh({
  actorId,
  enabled = true,
  workspaceScope,
}: {
  actorId?: string;
  enabled?: boolean;
  workspaceScope?: string;
} = {}) {
  const pathname = usePathname();
  const actor = useWorkspaceActor();
  const resolvedActorId = actorId ?? actor?.actorId ?? null;
  const resolvedWorkspaceScope =
    workspaceScope ?? deriveWorkspaceScope(pathname);
  const protectedPage = Boolean(
    pathname &&
    !/^\/(?:en|vi)?\/?$/.test(pathname) &&
    !/(?:^|\/)(?:login|verify-token|auth)(?:\/|$)/.test(pathname)
  );
  useQuery({
    queryKey: accountAssuranceRefreshQueryKey(
      resolvedActorId,
      resolvedWorkspaceScope
    ),
    queryFn: async () => {
      try {
        await getCurrentUserProfile();
        return true;
      } catch (error) {
        if (isUnauthenticatedError(error)) return false;
        throw error;
      }
    },
    enabled: enabled && protectedPage,
    staleTime: ACCOUNT_ASSURANCE_RECHECK_MS,
    gcTime: ACCOUNT_ASSURANCE_GC_MS,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    throwOnError: false,
  });
  return null;
}
