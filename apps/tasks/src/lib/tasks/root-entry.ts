import {
  getCurrentUserDefaultWorkspace,
  getUserConfig,
  type withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  readWithinBoardBudget,
  withBoardReadBudget,
} from './board-read-budget';
import { resolveTaskBoardEntrypoint } from './task-board-entrypoint';

/** Query flags that keep a root request from opening a board. */
const ROOT_REDIRECT_EXCLUSIONS = ['no-redirect', 'hash-nav', 'multiAccount'];

export function isRootRedirectExcluded(search: URLSearchParams) {
  return ROOT_REDIRECT_EXCLUSIONS.some((flag) => search.has(flag));
}

/**
 * The workspace the root opens: `TASKS_FORCE_DEFAULT_WORKSPACE_REDIRECT`
 * picks the user's default workspace, else personal. The preference is
 * optional, so a failed or stalled read falls back to personal at the
 * board-read deadline instead of holding the redirect.
 */
async function readPreferredTarget(
  auth: ReturnType<typeof withForwardedInternalApiAuth>,
  requestSignal?: AbortSignal
) {
  try {
    return await withBoardReadBudget(async (signal) => {
      const api = { ...auth, signal };
      const config = await readWithinBoardBudget(signal, () =>
        getUserConfig('TASKS_FORCE_DEFAULT_WORKSPACE_REDIRECT', api)
      );
      if (config?.value !== 'true') return 'personal';

      const defaultWorkspace = await readWithinBoardBudget(signal, () =>
        getCurrentUserDefaultWorkspace(api)
      );
      if (!defaultWorkspace || defaultWorkspace.personal) return 'personal';
      return defaultWorkspace.id === ROOT_WORKSPACE_ID
        ? 'internal'
        : defaultWorkspace.id;
    }, requestSignal);
  } catch {
    console.warn(
      'Could not resolve the preferred Tasks workspace; using personal'
    );
    return 'personal';
  }
}

/**
 * Where an authenticated request for the app root (`/` or `/<locale>`) goes:
 * the preferred workspace (`TASKS_FORCE_DEFAULT_WORKSPACE_REDIRECT`, else
 * personal) and its entry board, keeping the query. Without a board, the
 * caller renders the localized task entrypoint instead. Shared by `proxy.ts`
 * (document requests) and the native page loader (client navigation), so
 * both reach the same destination. Paths are app-relative.
 */
export async function resolveTasksRootEntry({
  auth,
  locale,
  localePrefixed,
  search,
  requestHeaders,
  requestSignal,
}: {
  auth: ReturnType<typeof withForwardedInternalApiAuth>;
  locale: string;
  /** Whether the request path carried the locale (`/vi`). */
  localePrefixed: boolean;
  /** Including the leading `?`, or empty. */
  search: string;
  /** Incoming request headers for direct server-side board provisioning. */
  requestHeaders?: Pick<Headers, 'get'>;
  /** Cancels the reads when the client disconnects. */
  requestSignal?: AbortSignal;
}): Promise<
  | { kind: 'board'; target: string; path: string }
  | { kind: 'entrypoint'; target: string; path: string }
> {
  const boardOptions = {
    locale,
    ...(requestHeaders && { requestHeaders }),
    ...(requestSignal && { requestSignal }),
  };
  // Personal is the destination unless the user forces another default
  // workspace, so its board resolves while that preference loads instead of
  // after it. When another workspace wins, the personal result is unused.
  const personalBoard = resolveTaskBoardEntrypoint(
    'personal',
    auth,
    boardOptions
  );
  personalBoard.catch(() => {});
  const target = await readPreferredTarget(auth, requestSignal);

  try {
    const boardId = await (target === 'personal'
      ? personalBoard
      : resolveTaskBoardEntrypoint(target, auth, boardOptions));

    if (boardId) {
      const localePrefix = localePrefixed ? `/${locale}` : '';
      return {
        kind: 'board',
        target,
        path: `${localePrefix}/${target}/boards/${boardId}${search}`,
      };
    }
  } catch {
    console.warn(
      'Could not resolve the Tasks board at the app root; using the task entrypoint'
    );
  }

  // The localized App Router pathname, as next-intl would rewrite it.
  return {
    kind: 'entrypoint',
    target,
    path: `/${locale}/${target}/tasks${search}`,
  };
}
