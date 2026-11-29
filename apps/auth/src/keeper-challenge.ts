import {
  deriveVaultChallenge,
  VAULT_ORIGIN,
  VAULT_RP_ID,
} from '@tuturuuu/session/stepup';
import { firstRow, type SqlRunner } from './sql';

type Scope = Parameters<typeof deriveVaultChallenge>[1];
type Session = Pick<Scope, 'vaultUserId' | 'sessionId' | 'sessionGeneration'>;

const TTL_MS = 120_000;

export function createKeeperChallenges<Assertion>(input: {
  sql: SqlRunner;
  now: () => number;
  /** Read the authoritative Vault child session without caching. */
  readLiveSession: (sessionId: string) => Promise<Session | null>;
  /** Verify against the active witnessed credential and its counter policy. */
  verifyAssertion: (input: {
    assertion: Assertion;
    vaultUserId: string;
    expectedChallenge: string;
    expectedOrigin: typeof VAULT_ORIGIN;
    expectedRpId: typeof VAULT_RP_ID;
    requireUserVerification: true;
  }) => Promise<boolean>;
}) {
  const { sql, now } = input;
  sql
    .exec(
      'CREATE TABLE IF NOT EXISTS keeper_challenges (challenge TEXT PRIMARY KEY NOT NULL, nonce TEXT NOT NULL, expires_at INTEGER NOT NULL)'
    )
    .toArray();
  sql
    .exec(
      'CREATE INDEX IF NOT EXISTS keeper_challenges_expiry ON keeper_challenges (expires_at)'
    )
    .toArray();

  async function isLive(session: Session) {
    const current = await input.readLiveSession(session.sessionId);
    return (
      current?.sessionId === session.sessionId &&
      current.vaultUserId === session.vaultUserId &&
      current.sessionGeneration === session.sessionGeneration
    );
  }

  return {
    async issue(scope: Scope) {
      const bound = { ...scope };
      const nonce = crypto.getRandomValues(new Uint8Array(32));
      const challenge = await deriveVaultChallenge(nonce, bound);
      if (!challenge || !(await isLive(bound))) return null;
      const issuedAt = now();
      const expiresAt = issuedAt + TTL_MS;
      sql
        .exec(
          'DELETE FROM keeper_challenges WHERE rowid IN (SELECT rowid FROM keeper_challenges WHERE expires_at <= ? ORDER BY expires_at LIMIT 16)',
          issuedAt
        )
        .toArray();
      sql
        .exec(
          'INSERT INTO keeper_challenges (challenge, nonce, expires_at) VALUES (?, ?, ?)',
          challenge,
          btoa(String.fromCharCode(...nonce)),
          expiresAt
        )
        .toArray();
      return { challenge, expiresAt };
    },

    async consume({
      assertion,
      challenge,
      scope,
    }: {
      assertion: Assertion;
      challenge: string;
      scope: Scope;
    }) {
      const bound = { ...scope };
      const row = firstRow(
        sql,
        'SELECT nonce FROM keeper_challenges WHERE challenge = ? AND expires_at > ?',
        challenge,
        now()
      );
      if (typeof row?.nonce !== 'string') return false;

      const nonce = Uint8Array.from(atob(row.nonce), (byte) =>
        byte.charCodeAt(0)
      );
      if ((await deriveVaultChallenge(nonce, bound)) !== challenge)
        return false;
      if (!(await isLive(bound))) return false;
      const verified = await input.verifyAssertion({
        assertion,
        vaultUserId: bound.vaultUserId,
        expectedChallenge: challenge,
        expectedOrigin: VAULT_ORIGIN,
        expectedRpId: VAULT_RP_ID,
        requireUserVerification: true,
      });
      if (verified !== true) return false;

      const consumed = firstRow(
        sql,
        'DELETE FROM keeper_challenges WHERE challenge = ? AND nonce = ? AND expires_at > ? RETURNING expires_at',
        challenge,
        row.nonce,
        now()
      );
      const expiresAt = consumed?.expires_at;
      return (
        typeof expiresAt === 'number' &&
        (await isLive(bound)) &&
        now() < expiresAt
      );
    },
  };
}
