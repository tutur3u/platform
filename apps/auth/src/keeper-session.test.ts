import type { FenceSnapshot } from '@tuturuuu/session/control';
import { emptyDeviceState, type SessionRow } from '@tuturuuu/session/device';
import { expect, it, vi } from 'vitest';
import { memorySql } from './__tests__/sqlite';
import { createKeeperChallenges } from './keeper-challenge';
import { createKeeperSessionReader } from './keeper-session';

const scope = {
  act: 'vault.method-manage' as const,
  vaultUserId: 'owner',
  sessionId: 'child',
  sessionGeneration: 3,
  operationId: 'operation',
  parameters: {},
};

function fixture() {
  const clock = { now: 1_000 };
  const parent: SessionRow = {
    sid: 'parent',
    userId: 'owner' as SessionRow['userId'],
    kind: 'browser',
    parentSid: null,
    host: null,
    callback: null,
    createdAt: 0,
    lastSeenAt: 0,
    idleExpiresAt: 2_000,
    absoluteExpiresAt: 3_000,
    authTime: 0,
    aal: 'aal2',
    amr: [],
    provider: null,
    providerSubject: null,
    upstream: null,
    epochSeen: 1,
    revokedAt: null,
    revokedReason: null,
    reservationId: 'reservation',
    factors: [],
    secondFactorSatisfied: true,
    childSecretHash: null,
  };
  const child: SessionRow = {
    ...parent,
    sid: 'child',
    kind: 'child',
    host: 'vault.tuturuuu.com',
    parentSid: parent.sid,
    childSecretHash: new Uint8Array(32),
  };
  const state = {
    ...emptyDeviceState(),
    gen: 3,
    sessions: { [parent.sid]: parent, [child.sid]: child },
  };
  const readFence = vi.fn(async (): Promise<FenceSnapshot> => ({
    mode: 'running' as const,
    version: 1,
    readAtMs: clock.now,
  }));
  const readEpoch = vi.fn(async () => ({
    userId: parent.userId,
    epoch: 1,
    readAtMs: clock.now,
    status: 'fresh' as const,
  }));
  const readDevice = vi.fn(async () => state);
  const readLiveSession = createKeeperSessionReader({
    now: () => clock.now,
    fenceFloor: 'running',
    readFence,
    readEpoch,
    readDevice,
  });
  return {
    clock,
    child,
    parent,
    state,
    readFence,
    readEpoch,
    readDevice,
    readLiveSession,
  };
}

it('rechecks central authority after assertion verification', async () => {
  const fixtureState = fixture();
  const { sql } = memorySql();
  const keeper = createKeeperChallenges({
    keeperStorage: { sql },
    now: () => fixtureState.clock.now,
    readLiveSession: fixtureState.readLiveSession,
    verifyAssertion: async () => {
      fixtureState.state.gen += 1;
      return true;
    },
  });

  const issued = await keeper.issue(scope);
  expect(issued).not.toBeNull();
  if (!issued) throw new Error('Expected a challenge');
  expect(await keeper.consume({ assertion: {}, scope, ...issued })).toBe(false);
  expect(fixtureState.readDevice).toHaveBeenCalledTimes(3);
  expect(fixtureState.readFence).toHaveBeenCalledTimes(3);
  expect(fixtureState.readEpoch).toHaveBeenCalledTimes(3);
});

it('requires the exact Vault child and both live deadlines', async () => {
  const { child, parent, clock, readLiveSession } = fixture();
  expect(await readLiveSession(scope)).toMatchObject({
    sessionId: 'child',
    sessionGeneration: 3,
    vaultUserId: 'owner',
  });
  expect(await readLiveSession({ ...scope, vaultUserId: 'other' })).toBeNull();
  expect(await readLiveSession({ ...scope, sessionId: 'parent' })).toBeNull();
  expect(await readLiveSession({ ...scope, sessionId: 'missing' })).toBeNull();

  child.host = 'other.tuturuuu.com';
  expect(await readLiveSession(scope)).toBeNull();
  child.host = 'vault.tuturuuu.com';
  child.revokedAt = clock.now;
  expect(await readLiveSession(scope)).toBeNull();
  child.revokedAt = null;
  parent.revokedAt = clock.now;
  expect(await readLiveSession(scope)).toBeNull();
  parent.revokedAt = null;
  parent.idleExpiresAt = clock.now;
  expect(await readLiveSession(scope)).toBeNull();
  parent.idleExpiresAt = 2_000;
  child.absoluteExpiresAt = clock.now;
  expect(await readLiveSession(scope)).toBeNull();
});

it('fails closed when central authority is unavailable or the epoch has changed', async () => {
  const { readFence, readEpoch, readDevice, readLiveSession } = fixture();
  expect(await readLiveSession(scope)).not.toBeNull();
  for (const read of [readFence, readEpoch, readDevice]) {
    read.mockRejectedValueOnce(new Error('Unavailable'));
    expect(await readLiveSession(scope)).toBeNull();
  }
  readEpoch.mockImplementationOnce(async () => ({
    userId: 'owner' as SessionRow['userId'],
    epoch: 2,
    readAtMs: 1_000,
    status: 'fresh',
  }));
  expect(await readLiveSession(scope)).toBeNull();
});

it('honors stop and stale reads from SessionControl', async () => {
  const { clock, readFence, readEpoch, readLiveSession } = fixture();
  readFence.mockResolvedValueOnce({
    mode: 'issuance_stopped',
    version: 2,
    readAtMs: clock.now,
  });
  expect(await readLiveSession(scope)).toBeNull();
  readFence.mockResolvedValueOnce({
    mode: 'running',
    version: 1,
    readAtMs: clock.now - 10_001,
  });
  expect(await readLiveSession(scope)).toBeNull();
  expect(readEpoch).not.toHaveBeenCalled();
});
