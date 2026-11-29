import { randomUUID } from 'node:crypto';
import type {
  CliRemoteTokenExchangeResult,
  CliSessionStore,
  CliSessionSummary,
} from './store';

type FakeSession = CliSessionSummary & { scopes: string[]; userId: string };
type FakeToken = {
  aiConsentRequired: boolean;
  consumedSessionId: string | null;
  createdAt: number;
  expiresAt: number;
  hash: string;
  label: string;
  mfa: unknown;
  minterSessionId: string;
  scopes: string[];
  targetHost: string;
  userId: string;
};

/**
 * In-memory stand-in for the `private.cli_*` routines with the same rules
 * (single consume, replay revocation, chaining, scope subset, 5 per hour).
 * The SQL itself is covered by apps/database/supabase/tests/cli-remote-sessions.sql.
 */
export function createFakeCliSessionStore(now: () => number = Date.now) {
  const sessions = new Map<string, FakeSession>();
  const tokens = new Map<string, FakeToken>();
  const audit: Array<{ event: string; outcome: string }> = [];
  const isActive = (session: FakeSession | undefined, userId: string) =>
    Boolean(
      session &&
      session.userId === userId &&
      !session.revokedAt &&
      Date.parse(session.expiresAt) > now()
    );

  const addSession = (
    input: Omit<
      FakeSession,
      'createdAt' | 'expiresAt' | 'id' | 'lastRefreshedAt' | 'revokedAt'
    > & {
      ttlSeconds: number;
    }
  ) => {
    const id = randomUUID();
    const { ttlSeconds, ...rest } = input;
    sessions.set(id, {
      ...rest,
      createdAt: new Date(now()).toISOString(),
      expiresAt: new Date(now() + ttlSeconds * 1000).toISOString(),
      id,
      lastRefreshedAt: null,
      revokedAt: null,
    });
    return id;
  };

  const store: CliSessionStore = {
    async exchangeRemoteToken({ refreshTtlSeconds, tokenHash }) {
      const token = tokens.get(tokenHash);
      let result: CliRemoteTokenExchangeResult;
      if (!token) result = { status: 'invalid' };
      else if (token.consumedSessionId) {
        const created = sessions.get(token.consumedSessionId);
        if (created && !created.revokedAt) {
          created.revokedAt = new Date(now()).toISOString();
        }
        result = { status: 'replayed' };
      } else if (token.expiresAt <= now()) result = { status: 'expired' };
      else {
        const minter = sessions.get(token.minterSessionId);
        if (
          !isActive(minter, token.userId) ||
          minter?.origin !== 'interactive'
        ) {
          token.consumedSessionId = 'consumed';
          result = { status: 'minter_inactive' };
        } else {
          const sessionId = addSession({
            label: token.label,
            minterSessionId: token.minterSessionId,
            origin: 'remote',
            scopes: token.scopes.filter((scope) =>
              minter.scopes.includes(scope)
            ),
            targetHost: token.targetHost,
            ttlSeconds: refreshTtlSeconds,
            userId: token.userId,
          });
          token.consumedSessionId = sessionId;
          result = {
            aiConsentRequired: token.aiConsentRequired,
            label: token.label,
            mfa: (token.mfa ?? null) as never,
            sessionId,
            status: 'exchanged',
            userId: token.userId,
          };
        }
      }
      audit.push({ event: 'remote_token_exchange', outcome: result.status });
      return result;
    },
    async list({ actorSessionId, userId }) {
      if (!isActive(sessions.get(actorSessionId), userId)) {
        return { status: 'actor_inactive' };
      }
      return {
        sessions: [...sessions.values()]
          .filter((session) => session.userId === userId)
          .map(({ scopes: _scopes, userId: _userId, ...summary }) => summary),
        status: 'ok',
      };
    },
    async mintRemoteToken(input) {
      const minter = sessions.get(input.minterSessionId);
      const scopes = input.scopes ?? minter?.scopes ?? [];
      const minted = [...tokens.values()].filter(
        (token) =>
          token.userId === input.userId && token.createdAt > now() - 3_600_000
      ).length;
      const status = !isActive(minter, input.userId)
        ? 'minter_inactive'
        : minter?.origin !== 'interactive'
          ? 'chaining_denied'
          : !scopes.length ||
              !scopes.every((scope) => minter.scopes.includes(scope))
            ? 'scope_escalation'
            : minted >= 5
              ? 'rate_limited'
              : 'minted';
      audit.push({ event: 'remote_token_mint', outcome: status });
      if (status !== 'minted') return { expiresAt: null, status };
      tokens.set(input.tokenHash, {
        aiConsentRequired: input.aiConsentRequired,
        consumedSessionId: null,
        createdAt: now(),
        expiresAt: now() + input.ttlSeconds * 1000,
        hash: input.tokenHash,
        label: input.label,
        mfa: input.mfa,
        minterSessionId: input.minterSessionId,
        scopes,
        targetHost: input.targetHost,
        userId: input.userId,
      });
      return {
        expiresAt: new Date(now() + input.ttlSeconds * 1000).toISOString(),
        status,
      };
    },
    async refresh({ sessionId, userId }) {
      const session = sessions.get(sessionId);
      if (!isActive(session, userId) || !session) return { status: 'inactive' };
      return { label: session.label, origin: session.origin, status: 'active' };
    },
    async register({ label, refreshTtlSeconds, userId }) {
      return addSession({
        label,
        minterSessionId: null,
        origin: 'interactive',
        scopes: ['cli:access'],
        targetHost: null,
        ttlSeconds: refreshTtlSeconds,
        userId,
      });
    },
    async revoke({ actorSessionId, sessionId, userId }) {
      const actor = actorSessionId ? sessions.get(actorSessionId) : undefined;
      const target = sessions.get(sessionId);
      const status =
        actorSessionId && !isActive(actor, userId)
          ? 'actor_inactive'
          : !target || target.userId !== userId
            ? 'not_found'
            : actor && actor.origin !== 'interactive' && actor.id !== target.id
              ? 'forbidden'
              : target.revokedAt
                ? 'already_revoked'
                : 'revoked';
      if (status === 'revoked' && target) {
        target.revokedAt = new Date(now()).toISOString();
      }
      audit.push({ event: 'session_revoke', outcome: status });
      return { status };
    },
  };

  return { audit, sessions, store, tokens };
}
