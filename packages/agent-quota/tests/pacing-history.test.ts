import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  appendPacingSnapshots,
  mergeObservationsIntoHistory,
  readPacingHistory,
} from '../src/pacing-history';
import type { AccountUsage } from '../src/types';
import { stateRoot } from '../src/state-root';

it('persists and reloads buckets whose IDs match inherited object methods', async () => {
  const directory = await mkdtemp(stateRoot('agent-quota-history-'));
  const path = join(directory, 'pacing-history.json');
  const now = new Date('2026-11-23T03:00:00.000Z');
  const observedAt = now.toISOString();
  const account: AccountUsage = {
    instanceId: 'toString',
    provider: 'claude',
    label: 'fixture',
    windows: [
      {
        id: 'valueOf',
        kind: 'short',
        usedPercent: 12,
        observedAt,
        authoritative: true,
        source: 'fixture',
      },
    ],
  };
  try {
    await appendPacingSnapshots([account], now, path);
    await appendPacingSnapshots([account], now, path);
    const history = await readPacingHistory(path);
    const expected = {
      toString: {
        valueOf: [{ observedAt, usedPercent: 12, resetsAt: null }],
      },
    };
    expect(history.samples).toEqual(expected);
    expect(mergeObservationsIntoHistory(history)).toEqual(expected);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('merges manual observations under their own pool and window IDs', () => {
  const observedAt = '2026-11-23T03:00:00.000Z';
  const merged = mergeObservationsIntoHistory({ version: 1, samples: {} }, [
    {
      pool: 'toString',
      measure: 'remaining',
      units: 'percent',
      value: 95,
      observedAt,
      windowId: 'valueOf',
      windowLabel: 'Session',
      provenance: 'fixture',
      confidence: 'manual',
    },
  ]);
  expect(merged).toEqual({
    toString: {
      valueOf: [{ observedAt, usedPercent: 5, resetsAt: null }],
    },
  });
});
