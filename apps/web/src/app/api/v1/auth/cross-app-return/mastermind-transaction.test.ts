// @vitest-environment node
import type { AbuseGuardBinding } from '@tuturuuu/utils/abuse-guard/client';
import {
  ABUSE_GUARD_PROTOCOL_VERSION,
  GUARD_DIGEST_PATTERN,
  type GuardRpc,
  type GuardRpcResponse,
  type GuardStepResult,
  guardRpcSchema,
} from '@tuturuuu/utils/abuse-guard/protocol';
import { configureAbuseGuardRuntime } from '@tuturuuu/utils/abuse-guard/select';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimMastermindTransaction } from './mastermind-transaction';

const PEPPER = 'm'.repeat(32);

function createStrictReplayBinding() {
  const kv = new Map<string, string>();
  const rpcs: GuardRpc[] = [];
  const binding: AbuseGuardBinding = {
    async run(rawRpc) {
      const parsed = guardRpcSchema.safeParse(rawRpc);
      if (!parsed.success) return { error: 'bad_request' };
      const rpc = parsed.data;
      rpcs.push(rpc);
      if (
        rpc.family === 'replay' &&
        (!rpc.fairness?.source || !rpc.fairness?.principal)
      ) {
        return { error: 'bad_request' };
      }
      const steps: GuardStepResult[] = rpc.steps.map((step) => ({
        results: step.cmds.map((cmd) => {
          const fullKey = `${step.p}:${'k' in cmd ? cmd.k : ''}`;
          if (cmd.op === 'kv.set') {
            if (cmd.mode === 'nx' && kv.has(fullKey)) {
              return { op: 'kv.set' as const, set: false };
            }
            kv.set(fullKey, cmd.v);
            return { op: 'kv.set' as const, set: true };
          }
          return { op: 'kv.del' as const, n: 0 };
        }),
      }));
      const response: GuardRpcResponse = {
        v: ABUSE_GUARD_PROTOCOL_VERSION,
        steps,
      };
      return response;
    },
  };
  return { binding, rpcs };
}

describe('claimMastermindTransaction abuse-guard replay contract', () => {
  const futureExpiry = () => Math.floor(Date.now() / 1000) + 300;

  beforeEach(() => {
    vi.stubEnv('ABUSE_GUARD_BACKEND', '');
    vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', '');
  });

  afterEach(() => {
    configureAbuseGuardRuntime(null);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('claims a transaction once with hashed replay fairness and rejects replay', async () => {
    const { binding, rpcs } = createStrictReplayBinding();
    configureAbuseGuardRuntime({
      binding,
      families: 'proxy,ratelimit,integrity,replay',
      pepper: PEPPER,
    });

    const tx = {
      codeChallenge: 'challenge-abc-123',
      expiresAt: futureExpiry(),
    } as Parameters<typeof claimMastermindTransaction>[0];

    await expect(
      claimMastermindTransaction(tx, {
        principal: 'user-1',
        sourceIp: '203.0.113.5',
      })
    ).resolves.toBe(true);
    await expect(
      claimMastermindTransaction(tx, {
        principal: 'user-1',
        sourceIp: '203.0.113.5',
      })
    ).resolves.toBe(false);

    expect(rpcs).toHaveLength(2);
    for (const rpc of rpcs) {
      expect(rpc.family).toBe('replay');
      expect(rpc.fairness?.source).toMatch(GUARD_DIGEST_PATTERN);
      expect(rpc.fairness?.principal).toMatch(GUARD_DIGEST_PATTERN);
    }
  });

  it('fails closed when principal is blank', async () => {
    const { binding, rpcs } = createStrictReplayBinding();
    configureAbuseGuardRuntime({
      binding,
      families: 'proxy,ratelimit,integrity,replay',
      pepper: PEPPER,
    });

    const tx = {
      codeChallenge: 'challenge-blank',
      expiresAt: futureExpiry(),
    } as Parameters<typeof claimMastermindTransaction>[0];

    await expect(
      claimMastermindTransaction(tx, { principal: '  ' })
    ).rejects.toThrow('Replay protection unavailable');
    expect(rpcs).toHaveLength(0);
  });
});
