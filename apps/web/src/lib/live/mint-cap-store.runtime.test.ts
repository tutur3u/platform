// @vitest-environment node
import {
  ABUSE_GUARD_FAMILIES,
  type AbuseGuardFamily,
} from '@tuturuuu/utils/abuse-guard/protocol';
import {
  configureAbuseGuardRuntime,
  selectAbuseGuard,
} from '@tuturuuu/utils/abuse-guard/select';
import { afterEach, describe, expect, it, vi } from 'vitest';

const getUpstash = vi.fn();
vi.mock('@tuturuuu/email-service', () => ({ sendSystemEmail: vi.fn() }));
vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  getUpstashRatelimitRedisClient: () => getUpstash(),
}));
// The proxy installs the runtime on a guard Worker; these tests install it.
vi.mock('@/lib/web-identity-abuse-guard', () => ({
  configureWebIdentityAbuseGuard: () => {},
}));

import { createLiveMintGuard, readLiveMintConfig } from './mint-cap';

// The api-core Worker's ABUSE_GUARD_FAMILIES before and after `live`.
const WITHOUT_LIVE = 'proxy,ratelimit,integrity,replay';
const WITH_LIVE = `${WITHOUT_LIVE},live`;
const PEPPER = 'p'.repeat(40);
const actorId = '00000000-0000-4000-8000-000000000001';
const config = readLiveMintConfig({});
const day = 20_800;

type Rpc = { steps: readonly unknown[] };

function install(families: string, run: (rpc: Rpc) => Promise<unknown>) {
  configureAbuseGuardRuntime({ binding: { run }, pepper: PEPPER, families });
}

function reply(result: Record<string, unknown>) {
  return async (rpc: Rpc) => ({
    v: 1,
    steps: rpc.steps.map(() => ({ results: [result] })),
  });
}

const granted = {
  op: 'live.reserve',
  ok: true,
  at: 1_800_000_000_000,
  expiresAt: 1_800_000_300_000,
  reserved: 0,
  spent: 0,
  limit: 50_000_000,
  alert: 0,
  day,
};

afterEach(() => {
  configureAbuseGuardRuntime(null);
  getUpstash.mockReset();
});

describe('Live mint store on a guard Worker without Redis', () => {
  it('refuses every paid mint while `live` is unassigned', async () => {
    install(WITHOUT_LIVE, reply(granted));
    getUpstash.mockResolvedValue(null);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      createLiveMintGuard()({ actorId, isFree: false, config })
    ).rejects.toMatchObject({
      status: 503,
      code: 'LIVE_MINT_STORE_UNAVAILABLE',
    });
    error.mockRestore();
  });

  it('admits a paid mint through the binding once `live` is assigned', async () => {
    const run = vi.fn(reply(granted));
    install(WITH_LIVE, run);
    const admission = await createLiveMintGuard()({
      actorId,
      isFree: false,
      config,
    });
    expect(admission.expiresAt).toBe(new Date(granted.expiresAt).toISOString());
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toMatchObject({ family: 'live' });
    expect(getUpstash).not.toHaveBeenCalled();
  });

  it('keeps the actor cap: a refused reservation admits nothing', async () => {
    install(
      WITH_LIVE,
      reply({
        op: 'live.reserve',
        ok: false,
        reason: 'actor',
        retryAfterS: 3600,
        spent: 0,
        limit: 50_000_000,
        alert: 0,
        day,
      })
    );
    await expect(
      createLiveMintGuard()({ actorId, isFree: false, config })
    ).rejects.toMatchObject({ status: 429, code: 'LIVE_MINT_ACTOR_LIMIT' });
  });

  it('fails closed, once, when the guard is unreachable', async () => {
    const run = vi.fn(async () => {
      throw new Error('guard down');
    });
    install(WITH_LIVE, run);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      createLiveMintGuard()({ actorId, isFree: false, config })
    ).rejects.toMatchObject({
      status: 503,
      code: 'LIVE_MINT_STORE_UNAVAILABLE',
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(getUpstash).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('refuses free mints before any store call', async () => {
    const run = vi.fn(reply(granted));
    install(WITH_LIVE, run);
    await expect(
      createLiveMintGuard()({ actorId, isFree: true, config })
    ).rejects.toMatchObject({ status: 503, code: 'LIVE_MINT_DISABLED' });
    expect(run).not.toHaveBeenCalled();
  });

  it('changes no other family store selection', () => {
    const kinds = (families: string) => {
      install(families, reply(granted));
      return Object.fromEntries(
        ABUSE_GUARD_FAMILIES.map((family: AbuseGuardFamily) => [
          family,
          selectAbuseGuard(family, {}).kind,
        ])
      );
    };
    const before = kinds(WITHOUT_LIVE);
    const after = kinds(WITH_LIVE);
    expect(before.live).toBe('legacy');
    expect(after.live).toBe('durable-object');
    expect({ ...after, live: before.live }).toEqual(before);
  });
});
