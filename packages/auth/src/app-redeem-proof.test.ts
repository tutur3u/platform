import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRedeemProof,
  requiresWorkerRedeemProof,
  verifyAppRedeemProof,
  WORKER_ONLY_REDEEM_TARGETS,
} from './app-redeem-proof';

describe('Worker-only redeem proof', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('names the same targets as the newest database list', () => {
    const folder = join(
      __dirname,
      '../../../apps/database/supabase/migrations'
    );
    const list = readdirSync(folder)
      .filter((file) => file.endsWith('.sql'))
      .sort()
      .reverse()
      .map((file) =>
        /function private\.cross_app_worker_only_target_names\(\)[\s\S]*?array\[([\s\S]*?)\]::text\[\]/iu.exec(
          readFileSync(join(folder, file), 'utf8')
        )
      )
      .find((match) => match !== null)?.[1];
    const names = [...(list ?? '').matchAll(/'([^']+)'/gu)].map(
      ([, name]) => name
    );
    expect(names.sort()).toEqual([...WORKER_ONLY_REDEEM_TARGETS].sort());
  });

  it('applies to Desktop, Mastermind and Worlds', () => {
    expect(requiresWorkerRedeemProof('desktop')).toBe(true);
    expect(requiresWorkerRedeemProof(' Mastermind ')).toBe(true);
    expect(requiresWorkerRedeemProof('worlds')).toBe(true);
    expect(requiresWorkerRedeemProof('calendar')).toBe(false);
  });

  it('binds the proof to target, credential and secret', () => {
    const proof = createAppRedeemProof('mastermind', 'cred', 'secret-a');
    const check = (
      overrides: Partial<Parameters<typeof verifyAppRedeemProof>[0]>,
      secret = 'secret-a'
    ) =>
      verifyAppRedeemProof(
        { targetApp: 'mastermind', credential: 'cred', proof, ...overrides },
        secret
      );
    expect(check({})).toBe(true);
    expect(check({ credential: 'other' })).toBe(false);
    expect(check({ targetApp: 'calendar' })).toBe(false);
    expect(check({ proof: null })).toBe(false);
    expect(check({ proof: `${proof}x` })).toBe(false);
    expect(check({}, 'secret-b')).toBe(false);
  });

  it('accepts the next coordination secret during rotation', () => {
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'current'.repeat(6));
    vi.stubEnv('APP_COORDINATION_TOKEN_NEXT_SECRET', 'next'.repeat(9));
    for (const secret of ['current'.repeat(6), 'next'.repeat(9)]) {
      expect(
        verifyAppRedeemProof({
          targetApp: 'mastermind',
          credential: 'cred',
          proof: createAppRedeemProof('mastermind', 'cred', secret),
        })
      ).toBe(true);
    }
  });
});
