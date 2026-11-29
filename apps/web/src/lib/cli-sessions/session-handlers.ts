import { isCliSessionId, jsonNoStore, resolveCliCaller } from './remote-token';
import type { CliSessionStore } from './store';

/** Lists the caller's unexpired CLI sessions, revoked ones included. */
export async function handleCliSessionList(
  request: Request,
  store: CliSessionStore
) {
  const resolved = resolveCliCaller(request);
  if (!resolved.ok) return resolved.response;
  const { caller } = resolved;

  try {
    const result = await store.list({
      actorSessionId: caller.sessionId,
      userId: caller.userId,
    });
    if (result.status !== 'ok') {
      return jsonNoStore(
        {
          code: 'CLI_SESSION_INACTIVE',
          error: 'This CLI session is no longer active. Run ttr login again.',
        },
        { status: 401 }
      );
    }
    return jsonNoStore({
      currentSessionId: caller.sessionId,
      sessions: result.sessions,
    });
  } catch {
    return jsonNoStore(
      { error: 'CLI sessions temporarily unavailable' },
      { headers: { 'Retry-After': '30' }, status: 503 }
    );
  }
}

const REVOKE_RESPONSES = {
  actor_inactive: {
    body: {
      code: 'CLI_SESSION_INACTIVE',
      error: 'This CLI session is no longer active. Run ttr login again.',
    },
    status: 401,
  },
  already_revoked: { body: { revoked: true }, status: 200 },
  forbidden: {
    body: {
      code: 'CLI_SESSION_REVOKE_FORBIDDEN',
      error: 'A remote session can only revoke itself.',
    },
    status: 403,
  },
  not_found: { body: { error: 'CLI session not found' }, status: 404 },
  revoked: { body: { revoked: true }, status: 200 },
} as const;

/**
 * Revokes one CLI session. An interactive session may revoke any session of
 * its user; a remote session only itself. Other sessions keep working.
 */
export async function handleCliSessionRevoke(
  request: Request,
  sessionId: string,
  store: CliSessionStore
) {
  const resolved = resolveCliCaller(request);
  if (!resolved.ok) return resolved.response;
  const { caller } = resolved;

  if (!isCliSessionId(sessionId)) {
    return jsonNoStore({ error: 'CLI session not found' }, { status: 404 });
  }

  try {
    const { status } = await store.revoke({
      actorSessionId: caller.sessionId,
      sessionId,
      userId: caller.userId,
    });
    const response = REVOKE_RESPONSES[status];
    return jsonNoStore(
      { ...response.body, ...(response.status === 200 ? { sessionId } : {}) },
      { status: response.status }
    );
  } catch {
    return jsonNoStore(
      { error: 'CLI sessions temporarily unavailable' },
      { headers: { 'Retry-After': '30' }, status: 503 }
    );
  }
}
