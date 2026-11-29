import {
  fenceDecision,
  type FenceSnapshot,
  parseFenceFloor,
} from '@tuturuuu/session/control';
import {
  checkEpochRead,
  type DeviceState,
  type EpochRead,
  isLive,
} from '@tuturuuu/session/device';
import { VAULT_RP_ID } from '@tuturuuu/session/stepup';
import type { KeeperSessionReader } from './keeper-challenge';

export function createKeeperSessionReader(input: {
  now: () => number;
  fenceFloor: string | null | undefined;
  /** Direct read from SessionControl. */
  readFence: () => Promise<FenceSnapshot>;
  /** Direct actor epoch read. */
  readEpoch: (actorId: string) => Promise<EpochRead>;
  /** Read the owning central device from trusted session routing. */
  readDevice: (childSessionId: string) => Promise<DeviceState | null>;
}): KeeperSessionReader {
  const floor = parseFenceFloor(input.fenceFloor);
  return async ({ act, sessionId, sessionGeneration, vaultUserId }) => {
    try {
      const operation = { kind: 'step_up', act } as const;
      const snapshot = await input.readFence();
      if (
        !fenceDecision({ operation, snapshot, floor, nowMs: input.now() })
          .allowed
      )
        return null;

      const epoch = await input.readEpoch(vaultUserId);
      const state = await input.readDevice(sessionId);
      const nowMs = input.now();
      if (
        !fenceDecision({ operation, snapshot, floor, nowMs }).allowed ||
        !state ||
        state.gen !== sessionGeneration ||
        !Object.hasOwn(state.sessions, sessionId)
      ) {
        return null;
      }

      const child = state.sessions[sessionId];
      if (
        !child ||
        child.sid !== sessionId ||
        child.kind !== 'child' ||
        child.host !== VAULT_RP_ID ||
        child.userId !== vaultUserId ||
        !isLive(state, child, nowMs)
      ) {
        return null;
      }

      const parent = child.parentSid
        ? state.sessions[child.parentSid]
        : undefined;
      const checked = checkEpochRead(epoch, child.userId, nowMs);
      if (
        !checked.ok ||
        !parent ||
        parent.userId !== child.userId ||
        child.epochSeen !== checked.epoch ||
        parent.epochSeen !== checked.epoch
      ) {
        return null;
      }

      return {
        sessionId: child.sid,
        sessionGeneration: state.gen,
        vaultUserId: child.userId,
      };
    } catch {
      return null;
    }
  };
}
