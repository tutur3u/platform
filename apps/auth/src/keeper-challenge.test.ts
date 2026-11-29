import { expect, it, vi } from 'vitest';
import { memorySql } from './__tests__/sqlite';
import { createKeeperChallenges } from './keeper-challenge';

const scope = {
  act: 'vault.item-read' as const,
  vaultUserId: 'owner',
  sessionId: 'session',
  sessionGeneration: 3,
  operationId: 'operation',
  itemId: 'item',
  itemVersion: 2,
  parameters: { purpose: 'reveal' },
};

function setup() {
  const { db, sql } = memorySql();
  const state = { now: 1_000 };
  const readLiveSession = vi.fn(
    async (
      _expected: Pick<typeof scope, 'sessionId'>
    ): Promise<typeof scope | null> => scope
  );
  const verifyAssertion = vi.fn(async () => true);
  const deps = {
    keeperStorage: { sql },
    now: () => state.now,
    readLiveSession,
    verifyAssertion,
  };
  const keeper = createKeeperChallenges(deps);
  return { db, deps, keeper, state, readLiveSession, verifyAssertion };
}

async function issue(keeper: ReturnType<typeof createKeeperChallenges>) {
  const issued = await keeper.issue(scope);
  if (!issued) throw new Error('Expected a challenge');
  return { assertion: 'fixture', scope, ...issued };
}

it('admits one concurrent consumer and rejects replay through a new lifecycle instance', async () => {
  const { deps, keeper, verifyAssertion } = setup();
  const request = await issue(keeper);
  const reopened = createKeeperChallenges(deps);
  const results = await Promise.all([
    keeper.consume(request),
    reopened.consume(request),
  ]);
  expect(results.sort()).toEqual([false, true]);
  expect(await reopened.consume(request)).toBe(false);
  expect(verifyAssertion).toHaveBeenCalledWith({
    assertion: 'fixture',
    vaultUserId: 'owner',
    expectedChallenge: request.challenge,
    expectedOrigin: 'https://vault.tuturuuu.com',
    expectedRpId: 'vault.tuturuuu.com',
    requireUserVerification: true,
  });
});

it('rejects at the exact deadline, including when verification crosses it', async () => {
  const { keeper, state, verifyAssertion } = setup();
  const request = await issue(keeper);
  state.now = request.expiresAt - 1;
  verifyAssertion.mockImplementationOnce(async () => {
    state.now = request.expiresAt;
    return true;
  });
  expect(await keeper.consume(request)).toBe(false);
  expect(await keeper.consume(request)).toBe(false);
  expect(verifyAssertion).toHaveBeenCalledTimes(1);
});

it('rejects mismatched scope and invalid assertions without spending the challenge', async () => {
  const { keeper, verifyAssertion } = setup();
  const request = await issue(keeper);
  for (const mismatch of [
    { act: 'vault.item-delete' as const },
    { vaultUserId: 'other' },
    { sessionId: 'other' },
    { sessionGeneration: 4 },
    { operationId: 'other' },
    { itemId: 'other' },
    { itemVersion: 4 },
    { parameters: { purpose: 'export' } },
  ]) {
    expect(
      await keeper.consume({ ...request, scope: { ...scope, ...mismatch } })
    ).toBe(false);
  }
  expect(verifyAssertion).not.toHaveBeenCalled();
  verifyAssertion.mockResolvedValueOnce(false);
  expect(await keeper.consume(request)).toBe(false);
  expect(await keeper.consume(request)).toBe(true);
});

it('denies issuance and consumption for a revoked or superseded session', async () => {
  const { keeper, readLiveSession, verifyAssertion } = setup();
  const request = await issue(keeper);
  verifyAssertion.mockImplementationOnce(async () => {
    readLiveSession.mockResolvedValue(null);
    return true;
  });
  expect(await keeper.consume(request)).toBe(false);
  expect(await keeper.issue(scope)).toBeNull();
  readLiveSession.mockResolvedValue(scope);
  expect(await keeper.consume(request)).toBe(false);
  const next = await issue(keeper);
  readLiveSession.mockResolvedValue({ ...scope, sessionGeneration: 4 });
  expect(await keeper.consume(next)).toBe(false);
  expect(verifyAssertion).toHaveBeenCalledTimes(1);
});

it('rejects if the post-consume liveness read runs past the deadline', async () => {
  const { keeper, readLiveSession, state } = setup();
  const request = await issue(keeper);
  readLiveSession
    .mockResolvedValueOnce(scope)
    .mockImplementationOnce(async () => {
      state.now = request.expiresAt;
      return scope;
    });
  expect(await keeper.consume(request)).toBe(false);
  expect(readLiveSession).toHaveBeenCalledTimes(3);
});

it('rejects a live session record for a different owner or session ID', async () => {
  const { keeper, readLiveSession, verifyAssertion } = setup();
  const request = await issue(keeper);
  readLiveSession.mockResolvedValueOnce({ ...scope, vaultUserId: 'other' });
  expect(await keeper.consume(request)).toBe(false);
  readLiveSession.mockResolvedValueOnce({ ...scope, sessionId: 'other' });
  expect(await keeper.consume(request)).toBe(false);
  expect(verifyAssertion).not.toHaveBeenCalled();
});

it('bounds concurrent issuance per session and retains spent issuance until expiry', async () => {
  const { deps, keeper, state } = setup();
  const reopened = createKeeperChallenges(deps);
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      (index % 2 ? keeper : reopened).issue(scope)
    )
  );
  const issued = results.filter((result) => result !== null);
  expect(issued).toHaveLength(4);
  for (const request of issued) {
    expect(
      await keeper.consume({ ...request, scope, assertion: 'fixture' })
    ).toBe(true);
  }
  expect(await reopened.issue(scope)).toBeNull();
  state.now += 120_000;
  expect(await reopened.issue(scope)).not.toBeNull();
});

it('enforces the owner limit across sessions and the global retained row limit', async () => {
  const { db, keeper, readLiveSession, state } = setup();
  readLiveSession.mockImplementation(async ({ sessionId }) => ({
    ...scope,
    sessionId,
    vaultUserId: sessionId.split('/')[0] ?? '',
  }));
  const issueFor = (vaultUserId: string, sessionId: string) =>
    keeper.issue({
      ...scope,
      vaultUserId,
      sessionId: `${vaultUserId}/${sessionId}`,
    });
  for (let index = 0; index < 8; index++) {
    expect(await issueFor('owner', String(index))).not.toBeNull();
  }
  expect(await issueFor('owner', 'extra')).toBeNull();
  const global = await Promise.all(
    Array.from({ length: 260 }, (_, index) =>
      issueFor(`owner-${index}`, 'session')
    )
  );
  expect(global.filter((result) => result !== null)).toHaveLength(248);
  const retained = () =>
    db.prepare('SELECT count(*) AS count FROM keeper_challenge_ledger').get()
      ?.count;
  expect(retained()).toBe(256);
  state.now += 120_000;
  expect(await issueFor('owner', 'next')).not.toBeNull();
  expect(retained()).toBe(241);
});

it('persists the stop fence across reopen and fences in-flight work', async () => {
  const { deps, keeper, readLiveSession, verifyAssertion } = setup();
  const request = await issue(keeper);
  const reopened = createKeeperChallenges(deps);
  readLiveSession.mockImplementationOnce(async () => {
    reopened.stop();
    return scope;
  });
  expect(await keeper.issue(scope)).toBeNull();
  expect(await createKeeperChallenges(deps).consume(request)).toBe(false);
  expect(verifyAssertion).not.toHaveBeenCalled();
});

it('fails closed on a storage error during consumption', async () => {
  const { db, keeper } = setup();
  const request = await issue(keeper);
  db.exec(`CREATE TRIGGER fail_consume BEFORE UPDATE ON keeper_challenge_ledger
    BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`);
  await expect(keeper.consume(request)).rejects.toThrow('fixture failure');
  db.exec('DROP TRIGGER fail_consume');
  expect(await keeper.consume(request)).toBe(true);
});

it('rejects a consumer when the Keeper stops during the final liveness check', async () => {
  const { keeper, deps, readLiveSession, state, db } = setup();
  const request = await issue(keeper);
  readLiveSession
    .mockResolvedValueOnce(scope)
    .mockImplementationOnce(async () => {
      createKeeperChallenges(deps).stop();
      return scope;
    });
  expect(await keeper.consume(request)).toBe(false);
  state.now = request.expiresAt;
  keeper.cleanupExpired();
  expect(
    db.prepare('SELECT count(*) AS count FROM keeper_challenge_ledger').get()
      ?.count
  ).toBe(0);
  expect(await keeper.issue(scope)).toBeNull();
});

it('rejects oversized stored identifiers before reading the live session', async () => {
  const { keeper, readLiveSession } = setup();
  expect(
    await keeper.issue({ ...scope, vaultUserId: 'a'.repeat(257) })
  ).toBeNull();
  expect(
    await keeper.issue({ ...scope, sessionId: 's'.repeat(257) })
  ).toBeNull();
  expect(readLiveSession).not.toHaveBeenCalled();
});
