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
  const { sql } = memorySql();
  const state = { now: 1_000 };
  const readLiveSession = vi.fn(
    async (): Promise<typeof scope | null> => scope
  );
  const verifyAssertion = vi.fn(async () => true);
  const deps = { sql, now: () => state.now, readLiveSession, verifyAssertion };
  const keeper = createKeeperChallenges(deps);
  return { deps, keeper, state, readLiveSession, verifyAssertion };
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
