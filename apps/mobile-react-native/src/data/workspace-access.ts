import type { SecurityChallenge } from '../auth/security-check';
import type { AuthorizedOptions } from './authorized';

/** What every feature needs to reach the servers. */
export interface ServerAccess extends AuthorizedOptions {
  readonly apiBase: string;
  readonly tasksBase: string;
  readonly challenge: SecurityChallenge;
  readonly newId: () => string;
}

/**
 * Server access for one account in one workspace. It ends when either of them
 * changes: no request leaves after that, no answer arrives, and
 * `sessionEnded` does nothing.
 */
export interface WorkspaceAccess extends ServerAccess {
  readonly userId: string;
  /** Aborted when the account or workspace on screen changes. */
  readonly signal: AbortSignal;
  /** Call it when the server answers that the person must sign in again. */
  readonly sessionEnded: () => void;
}

export function workspaceAccess(
  server: ServerAccess,
  scope: Pick<WorkspaceAccess, 'userId' | 'signal' | 'sessionEnded'>
): WorkspaceAccess {
  const { signal } = scope;
  const goOn = () => {
    if (signal.aborted) throw new Error('stopped');
  };
  return {
    ...server,
    ...scope,
    // The next account's token must never serve a request of this one.
    token: async () => {
      if (signal.aborted) return null;
      const token = await server.token();
      return signal.aborted ? null : token;
    },
    fetch: async (url, init) => {
      goOn();
      const answer = await server.fetch(url, init);
      goOn();
      return answer;
    },
    sessionEnded: () => {
      if (!signal.aborted) scope.sessionEnded();
    },
  };
}
