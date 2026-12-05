// @vitest-environment node
import { selectAbuseGuard } from '@tuturuuu/utils/abuse-guard/select';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configurePayAbuseGuard } from './abuse-guard';

const PEPPER = 'p'.repeat(40);

afterEach(() => {
  configurePayAbuseGuard({});
  vi.unstubAllEnvs();
});

describe('configurePayAbuseGuard', () => {
  it('leaves every family on its current store while none is assigned', () => {
    const run = vi.fn();
    configurePayAbuseGuard({ ABUSE_GUARD: { run } });
    for (const family of ['proxy', 'ratelimit', 'integrity'] as const)
      expect(selectAbuseGuard(family, {}).kind).toBe('legacy');
    expect(run).not.toHaveBeenCalled();
  });

  it('routes an assigned family through the service binding', async () => {
    const run = vi.fn(async (rpc: { steps: unknown[] }) => ({
      v: 1,
      steps: rpc.steps.map(() => ({ results: [{ op: 'kv.get', v: null }] })),
    }));
    configurePayAbuseGuard({
      ABUSE_GUARD: { run },
      ABUSE_GUARD_KEY_PEPPER: PEPPER,
      ABUSE_GUARD_FAMILIES: 'proxy',
    });
    const selection = selectAbuseGuard('proxy', {});
    expect(selection.kind).toBe('durable-object');
    if (selection.kind === 'durable-object')
      await selection.client.get('probe');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('reports an assigned family off, never legacy, without its pepper', () => {
    configurePayAbuseGuard({
      ABUSE_GUARD: { run: vi.fn() },
      ABUSE_GUARD_FAMILIES: 'proxy',
    });
    expect(selectAbuseGuard('proxy', {}).kind).toBe('off');
  });
});
