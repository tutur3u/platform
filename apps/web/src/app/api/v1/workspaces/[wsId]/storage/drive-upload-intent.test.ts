// @vitest-environment node
import { WorkspaceStorageError } from '@tuturuuu/storage-core/workspace-storage-provider';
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
import {
  consumeDriveUploadIntent,
  issueDriveUploadIntent,
  readLegacyDriveUploadIntent,
} from './drive-upload-intent';

const PEPPER = 'p'.repeat(32);

function createStrictReplayBinding() {
  const kv = new Map<string, string>();
  const rpcs: GuardRpc[] = [];
  const binding: AbuseGuardBinding = {
    async run(rawRpc) {
      const parsed = guardRpcSchema.safeParse(rawRpc);
      if (!parsed.success) return { error: 'bad_request' };
      const rpc = parsed.data;
      rpcs.push(rpc);
      // Mirrors apps/abuse-guard/src/worker.ts:117-125.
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
          if (cmd.op === 'kv.get') {
            return { op: 'kv.get' as const, v: kv.get(fullKey) ?? null };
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

describe('drive-upload-intent abuse-guard replay contract', () => {
  const bindingInput = {
    userId: 'user-123',
    wsId: '00000000-0000-0000-0000-000000000001',
    path: 'docs/hello.txt',
  };

  beforeEach(() => {
    vi.stubEnv('ABUSE_GUARD_BACKEND', '');
    vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', '');
  });

  afterEach(() => {
    configureAbuseGuardRuntime(null);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('issues and consumes intents with hashed replay fairness even across IP changes', async () => {
    const { binding, rpcs } = createStrictReplayBinding();
    configureAbuseGuardRuntime({
      binding,
      families: 'proxy,ratelimit,integrity,replay',
      pepper: PEPPER,
    });

    const uploadId = await issueDriveUploadIntent(
      bindingInput,
      { provider: 'r2', size: 42 },
      false,
      '203.0.113.10'
    );
    const consumed = await consumeDriveUploadIntent(
      uploadId,
      bindingInput,
      '2001:db8:abcd:12::99'
    );

    expect(consumed).toMatchObject({ provider: 'r2', size: 42 });
    expect(rpcs).toHaveLength(3);
    for (const rpc of rpcs) {
      expect(rpc.family).toBe('replay');
      expect(rpc.fairness?.source).toMatch(GUARD_DIGEST_PATTERN);
      expect(rpc.fairness?.principal).toMatch(GUARD_DIGEST_PATTERN);
    }
    expect(rpcs[0]?.fairness?.principal).toBe(rpcs[1]?.fairness?.principal);
    expect(rpcs[0]?.fairness?.source).not.toBe(rpcs[1]?.fairness?.source);

    await expect(
      consumeDriveUploadIntent(uploadId, bindingInput, '203.0.113.10')
    ).rejects.toMatchObject({
      status: 409,
      message: 'Upload intent already consumed',
    });
  });

  it('rejects wrong-user consumption without spending the intent', async () => {
    const { binding } = createStrictReplayBinding();
    configureAbuseGuardRuntime({
      binding,
      families: 'proxy,ratelimit,integrity,replay',
      pepper: PEPPER,
    });

    const uploadId = await issueDriveUploadIntent(
      bindingInput,
      { provider: 'r2', size: 10 },
      false,
      '203.0.113.10'
    );

    await expect(
      consumeDriveUploadIntent(
        uploadId,
        { ...bindingInput, userId: 'other-user' },
        '203.0.113.10'
      )
    ).rejects.toMatchObject({
      status: 403,
      message: 'Upload intent does not match this upload',
    });

    await expect(
      consumeDriveUploadIntent(uploadId, bindingInput, '203.0.113.10')
    ).resolves.toMatchObject({ provider: 'r2', size: 10 });
  });

  it('supports legacy upload intent reads with replay fairness', async () => {
    const { binding, rpcs } = createStrictReplayBinding();
    configureAbuseGuardRuntime({
      binding,
      families: 'proxy,ratelimit,integrity,replay',
      pepper: PEPPER,
    });

    await issueDriveUploadIntent(
      bindingInput,
      { provider: 'supabase', size: 64 },
      true,
      '198.51.100.7'
    );
    const intent = await readLegacyDriveUploadIntent(
      bindingInput,
      '198.51.100.7'
    );

    expect(intent).toMatchObject({ provider: 'supabase', size: 64 });
    expect(rpcs).toHaveLength(3);
    for (const rpc of rpcs) {
      expect(rpc.fairness?.principal).toMatch(GUARD_DIGEST_PATTERN);
      expect(rpc.fairness?.source).toMatch(GUARD_DIGEST_PATTERN);
    }
  });

  it('fails closed with 503 and logs the guard failure code when the binding rejects', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureAbuseGuardRuntime({
      binding: {
        async run() {
          return { error: 'bad_request' };
        },
      },
      families: 'proxy,ratelimit,integrity,replay',
      pepper: PEPPER,
    });

    await expect(
      issueDriveUploadIntent(bindingInput, { provider: 'r2', size: 12 })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof WorkspaceStorageError &&
        err.status === 503 &&
        err.message === 'Upload intent store unavailable'
    );
    expect(errorSpy).toHaveBeenCalledWith(
      '[drive-upload-intent] store unavailable',
      'bad_request'
    );
  });

  it('fails closed with 503 when principal is blank', async () => {
    const { binding, rpcs } = createStrictReplayBinding();
    configureAbuseGuardRuntime({
      binding,
      families: 'proxy,ratelimit,integrity,replay',
      pepper: PEPPER,
    });

    await expect(
      issueDriveUploadIntent(
        { ...bindingInput, userId: '   ' },
        { provider: 'r2', size: 12 }
      )
    ).rejects.toMatchObject({
      status: 503,
      message: 'Upload intent store unavailable',
    });
    expect(rpcs).toHaveLength(0);
  });
});
