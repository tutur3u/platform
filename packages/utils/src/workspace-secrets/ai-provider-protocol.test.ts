import { describe, expect, it } from 'vitest';
import {
  AI_BYOK_ROLLOUT_DEADLINE,
  allowsWorkspaceAiProviderKeys,
} from './ai-provider-protocol';

const WS = '39120000-0000-4000-8000-0000000000b1';
const env = (expiresAt: string) => ({
  AI_BYOK_ENABLED: 'true',
  AI_BYOK_WORKSPACE_ALLOWLIST: WS,
  AI_BYOK_ALLOWLIST_EXPIRES_AT: expiresAt,
});
const before = Date.parse('2026-12-11T00:00:00Z');

describe('allowsWorkspaceAiProviderKeys rollout deadline', () => {
  it('ends at 12 December 2026 11:00 UTC', () => {
    expect(AI_BYOK_ROLLOUT_DEADLINE).toBe('2026-12-12T11:00:00Z');
  });

  it('admits a grant that ends exactly at the deadline', () => {
    expect(
      allowsWorkspaceAiProviderKeys(env('2026-12-12T11:00:00Z'), WS, before)
    ).toBe(true);
  });

  it('refuses a grant that outlasts the deadline', () => {
    expect(
      allowsWorkspaceAiProviderKeys(env('2026-12-12T11:00:01Z'), WS, before)
    ).toBe(false);
  });

  it('refuses once the grant has expired', () => {
    expect(
      allowsWorkspaceAiProviderKeys(
        env('2026-12-12T11:00:00Z'),
        WS,
        Date.parse('2026-12-12T11:00:00Z')
      )
    ).toBe(false);
  });

  it('refuses with the flag off', () => {
    expect(
      allowsWorkspaceAiProviderKeys(
        { ...env('2026-12-12T11:00:00Z'), AI_BYOK_ENABLED: 'false' },
        WS,
        before
      )
    ).toBe(false);
  });
});
