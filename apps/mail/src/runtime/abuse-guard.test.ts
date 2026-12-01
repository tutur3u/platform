import { selectAbuseGuard } from '@tuturuuu/utils/abuse-guard/select';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureMailAbuseGuard } from './abuse-guard';

const PEPPER = 'p'.repeat(40);

afterEach(() => {
  configureMailAbuseGuard({});
  vi.unstubAllEnvs();
});

describe('configureMailAbuseGuard', () => {
  it('routes assigned proxy family through the service binding and leaves other families untouched', async () => {
    const run = vi.fn(async (rpc: { steps: unknown[] }) => ({
      v: 1,
      steps: rpc.steps.map(() => ({ results: [{ op: 'kv.get', v: null }] })),
    }));
    configureMailAbuseGuard({
      ABUSE_GUARD: { run },
      ABUSE_GUARD_KEY_PEPPER: PEPPER,
      ABUSE_GUARD_FAMILIES: 'proxy',
    });
    const proxySelection = selectAbuseGuard('proxy', {});
    expect(proxySelection.kind).toBe('durable-object');
    if (proxySelection.kind === 'durable-object')
      await proxySelection.client.get('probe');
    expect(run).toHaveBeenCalledTimes(1);
    expect(selectAbuseGuard('replay', {}).kind).toBe('legacy');
    expect(selectAbuseGuard('ratelimit', {}).kind).toBe('legacy');
  });

  it('turns assigned proxy family off (fail-open) when the pepper is missing', () => {
    configureMailAbuseGuard({
      ABUSE_GUARD: { run: vi.fn() },
      ABUSE_GUARD_FAMILIES: 'proxy',
    });
    expect(selectAbuseGuard('proxy', {}).kind).toBe('off');
  });

  it('keeps assigned families off, never legacy, when the binding is absent', () => {
    vi.stubEnv('ABUSE_GUARD_FAMILIES', 'proxy');
    vi.stubEnv('ABUSE_GUARD_KEY_PEPPER', PEPPER);
    configureMailAbuseGuard({
      ABUSE_GUARD_FAMILIES: 'proxy',
      ABUSE_GUARD_KEY_PEPPER: PEPPER,
    });
    expect(selectAbuseGuard('proxy').kind).toBe('off');
    vi.stubEnv('ABUSE_GUARD_BACKEND', 'upstash');
    expect(selectAbuseGuard('proxy').kind).toBe('legacy');
    vi.stubEnv('ABUSE_GUARD_BACKEND', '');
    vi.stubEnv('ABUSE_GUARD_FAMILIES', '');
    expect(selectAbuseGuard('proxy').kind).toBe('legacy');
  });
});
