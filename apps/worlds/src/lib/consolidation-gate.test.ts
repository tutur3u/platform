import { afterEach, describe, expect, it, vi } from 'vitest';
import { readWorldsConsolidationGate } from './consolidation-flag.ts';
import {
  getWorldsConsolidationGate,
  loadWorldsConsolidationGate,
  resetWorldsConsolidationGateForTest,
  WORLDS_CONSOLIDATION_DISABLED,
} from './consolidation-gate.ts';
import { readWorkerConsolidationGate } from './consolidation-gate.server.ts';

const worker = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock('cloudflare:workers', () => ({
  get env() {
    return worker.env;
  },
}));
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ handler: (callback: () => unknown) => callback }),
}));

afterEach(() => {
  worker.env = {};
  resetWorldsConsolidationGateForTest();
  vi.unstubAllGlobals();
});

describe('Worlds consolidation gate', () => {
  it.each([
    undefined,
    null,
    false,
    'true',
    {},
    { WORLDS_CONSOLIDATION_ENABLED: true },
    { WORLDS_CONSOLIDATION_ENABLED: 'TRUE' },
    { WORLDS_CONSOLIDATION_ENABLED: ' true ' },
  ])('defaults to disabled for %j', (env) =>
    expect(readWorldsConsolidationGate(env)).toEqual(
      WORLDS_CONSOLIDATION_DISABLED
    )
  );

  it('reads the exact Worker binding and returns a safe fallback on read failure', async () => {
    worker.env = { WORLDS_CONSOLIDATION_ENABLED: 'true' };
    await expect(readWorkerConsolidationGate()).resolves.toEqual({
      consolidationEnabled: true,
    });
    await expect(loadWorldsConsolidationGate()).resolves.toEqual({
      consolidationEnabled: true,
    });
    Object.defineProperty(worker.env, 'WORLDS_CONSOLIDATION_ENABLED', {
      get() {
        throw new Error('binding unavailable');
      },
    });
    await expect(loadWorldsConsolidationGate()).resolves.toBe(
      WORLDS_CONSOLIDATION_DISABLED
    );
    expect(Object.isFrozen(WORLDS_CONSOLIDATION_DISABLED)).toBe(true);
  });

  it('shares one browser promise across concurrent and later navigation', async () => {
    vi.stubGlobal('window', {});
    const load = vi.fn(async () => ({ consolidationEnabled: true }));
    const first = getWorldsConsolidationGate(load);
    expect(getWorldsConsolidationGate(load)).toBe(first);
    await expect(first).resolves.toEqual({ consolidationEnabled: true });
    expect(getWorldsConsolidationGate(load)).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('retries in the browser after a failed read', async () => {
    vi.stubGlobal('window', {});
    const load = vi
      .fn(async () => ({ consolidationEnabled: true }))
      .mockRejectedValueOnce(new Error('offline'));
    await expect(getWorldsConsolidationGate(load)).resolves.toBe(
      WORLDS_CONSOLIDATION_DISABLED
    );
    await expect(getWorldsConsolidationGate(load)).resolves.toEqual({
      consolidationEnabled: true,
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps server requests independent and rejects malformed or failed reads', async () => {
    const load = vi
      .fn(async () => ({ consolidationEnabled: true }))
      .mockResolvedValueOnce({ consolidationEnabled: 'true' } as never)
      .mockRejectedValueOnce(new Error('unavailable'));
    await expect(getWorldsConsolidationGate(load)).resolves.toEqual(
      WORLDS_CONSOLIDATION_DISABLED
    );
    await expect(getWorldsConsolidationGate(load)).resolves.toBe(
      WORLDS_CONSOLIDATION_DISABLED
    );
    await expect(getWorldsConsolidationGate(load)).resolves.toEqual({
      consolidationEnabled: true,
    });
    expect(load).toHaveBeenCalledTimes(3);
  });
});
