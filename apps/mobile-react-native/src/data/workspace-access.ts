import type { SecurityChallenge } from '../auth/security-check';
import type { homePreferences } from '../features/dashboard/homePreferences';
import type { MessageKey } from '../l10n';
import type { AuthorizedOptions } from './authorized';
import type { KeptAdds } from './kept-adds';
import type { KeptEntries } from './kept-entries';

/**
 * What every feature needs to reach the servers. A feature with a server of its
 * own adds its address here, with a name that ends in `Base`, and in
 * `services.ts`. Only these addresses are ever sent the person's token.
 */
export interface ServerAccess extends AuthorizedOptions {
  readonly homeLayout?: typeof homePreferences;
  readonly apiBase: string;
  readonly tasksBase: string;
  readonly financeBase: string;
  readonly calendarBase: string;
  readonly challenge: SecurityChallenge;
  readonly newId: () => string;
  /** New events that are not confirmed, kept while the app is closed. */
  readonly keptAdds: KeptAdds;
  /** New habit entries that are not confirmed, kept the same way. */
  readonly keptEntries: KeptEntries;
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

/** What signing `userId` out would delete from this phone, in words. */
export const keptWork = async (
  { keptAdds, keptEntries }: Pick<ServerAccess, 'keptAdds' | 'keptEntries'>,
  userId: string
): Promise<readonly MessageKey[]> =>
  (
    await Promise.all([keptAdds.unsaved(userId), keptEntries.unsaved(userId)])
  ).flat();

/** The start of every address that may be sent the person's token. */
const ownAddresses = (server: ServerAccess): string[] =>
  Object.entries(server).flatMap(([name, value]) =>
    name.endsWith('Base') && typeof value === 'string' && value
      ? [`${value.replace(/\/+$/, '')}/`]
      : []
  );

export function workspaceAccess(
  server: ServerAccess,
  scope: Pick<WorkspaceAccess, 'userId' | 'signal' | 'sessionEnded'>
): WorkspaceAccess {
  const { signal } = scope;
  const own = ownAddresses(server);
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
      const withToken = new Headers(init.headers).has('Authorization');
      if (withToken && !own.some((address) => url.startsWith(address))) {
        throw new Error('This address may not be sent a token');
      }
      const answer = await server.fetch(url, {
        ...init,
        // A redirect could take the token to another server.
        ...(withToken && { redirect: 'error', credentials: 'omit' }),
      });
      goOn();
      // The body can take longer than the first part of the answer.
      const late =
        <T>(read: () => Promise<T>) =>
        async () => {
          const body = await read.call(answer);
          goOn();
          return body;
        };
      const { text, json, blob, arrayBuffer } = answer;
      return Object.assign(answer, {
        text: late(text),
        json: late(json),
        blob: late(blob),
        arrayBuffer: late(arrayBuffer),
      });
    },
    sessionEnded: () => {
      if (!signal.aborted) scope.sessionEnded();
    },
  };
}
