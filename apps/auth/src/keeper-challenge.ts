import {
  deriveVaultChallenge,
  VAULT_ORIGIN,
  VAULT_RP_ID,
} from '@tuturuuu/session/stepup';
import { firstRow, type SqlRunner } from './sql';

type Scope = Parameters<typeof deriveVaultChallenge>[1];
type Session = Pick<Scope, 'vaultUserId' | 'sessionId' | 'sessionGeneration'>;
export type KeeperSessionReader = (
  expected: Readonly<Session & Pick<Scope, 'act'>>
) => Promise<Session | null>;

const TTL_MS = 120_000;
const SESSION_LIMIT = 4;
const ACTOR_LIMIT = 8;
const GLOBAL_LIMIT = 256;
const CLEANUP_LIMIT = 16;
const MAX_ID_LENGTH = 256;

export function createKeeperChallenges<Assertion>(input: {
  /** SQLite storage of the single Keeper authority for this environment. */
  keeperStorage: { sql: SqlRunner };
  now: () => number;
  /** Read the authoritative Vault child session without caching. */
  readLiveSession: KeeperSessionReader;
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
  const {
    keeperStorage: { sql },
    now,
  } = input;
  sql
    .exec(
      `CREATE TABLE IF NOT EXISTS keeper_challenge_ledger (
        challenge TEXT PRIMARY KEY NOT NULL,
        nonce TEXT,
        actor_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      )`
    )
    .toArray();
  sql
    .exec(
      'CREATE INDEX IF NOT EXISTS keeper_challenge_ledger_expiry ON keeper_challenge_ledger (expires_at)'
    )
    .toArray();

  sql
    .exec(
      'CREATE TABLE IF NOT EXISTS keeper_challenge_stop (id INTEGER PRIMARY KEY CHECK (id = 1))'
    )
    .toArray();

  function stopped() {
    return (
      firstRow(sql, 'SELECT id FROM keeper_challenge_stop WHERE id = 1') !==
      undefined
    );
  }

  function cleanup(at: number) {
    sql
      .exec(
        `DELETE FROM keeper_challenge_ledger WHERE rowid IN (
        SELECT rowid FROM keeper_challenge_ledger WHERE expires_at <= ?
        ORDER BY expires_at LIMIT ?
      )`,
        at,
        CLEANUP_LIMIT
      )
      .toArray();
  }

  async function isLive(session: Session & Pick<Scope, 'act'>) {
    const current = await input.readLiveSession(session);
    return (
      current?.sessionId === session.sessionId &&
      current.vaultUserId === session.vaultUserId &&
      current.sessionGeneration === session.sessionGeneration
    );
  }

  return {
    /** Trusted Keeper control only. The fence is durable and idempotent. */
    stop() {
      sql
        .exec('INSERT OR IGNORE INTO keeper_challenge_stop (id) VALUES (1)')
        .toArray();
    },

    cleanupExpired() {
      cleanup(now());
    },

    async issue(scope: Scope) {
      if (stopped()) return null;
      const bound = { ...scope };
      if (
        typeof bound.vaultUserId !== 'string' ||
        bound.vaultUserId.length > MAX_ID_LENGTH ||
        typeof bound.sessionId !== 'string' ||
        bound.sessionId.length > MAX_ID_LENGTH
      ) {
        return null;
      }
      const nonce = crypto.getRandomValues(new Uint8Array(32));
      const challenge = await deriveVaultChallenge(nonce, bound);
      if (!challenge || !(await isLive(bound))) return null;
      const issuedAt = now();
      const expiresAt = issuedAt + TTL_MS;
      if (stopped()) return null;
      cleanup(issuedAt);

      // Spent rows count until their deadline. The insert admits against the
      // same SQLite snapshot it writes, across concurrent callers.
      const admitted = firstRow(
        sql,
        `INSERT INTO keeper_challenge_ledger
          (challenge, nonce, actor_id, session_id, expires_at)
        SELECT ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM keeper_challenge_stop)
          AND (SELECT count(*) FROM keeper_challenge_ledger) < ?
          AND (SELECT count(*) FROM keeper_challenge_ledger
               WHERE actor_id = ? AND expires_at > ?) < ?
          AND (SELECT count(*) FROM keeper_challenge_ledger
               WHERE actor_id = ? AND session_id = ? AND expires_at > ?) < ?
        RETURNING challenge`,
        challenge,
        btoa(String.fromCharCode(...nonce)),
        bound.vaultUserId,
        bound.sessionId,
        expiresAt,
        GLOBAL_LIMIT,
        bound.vaultUserId,
        issuedAt,
        ACTOR_LIMIT,
        bound.vaultUserId,
        bound.sessionId,
        issuedAt,
        SESSION_LIMIT
      );
      return admitted ? { challenge, expiresAt } : null;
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
        `SELECT nonce FROM keeper_challenge_ledger
       WHERE challenge = ? AND expires_at > ?
         AND NOT EXISTS (SELECT 1 FROM keeper_challenge_stop)`,
        challenge,
        now()
      );
      if (typeof row?.nonce !== 'string') return false;

      const nonce = Uint8Array.from(atob(row.nonce), (byte) =>
        byte.charCodeAt(0)
      );
      if ((await deriveVaultChallenge(nonce, bound)) !== challenge)
        return false;
      if (!(await isLive(bound)) || stopped()) return false;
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
        `UPDATE keeper_challenge_ledger SET nonce = NULL
        WHERE challenge = ? AND nonce = ? AND expires_at > ?
          AND NOT EXISTS (SELECT 1 FROM keeper_challenge_stop)
        RETURNING expires_at`,
        challenge,
        row.nonce,
        now()
      );
      const expiresAt = consumed?.expires_at;
      return (
        typeof expiresAt === 'number' &&
        (await isLive(bound)) &&
        !stopped() &&
        now() < expiresAt
      );
    },
  };
}
