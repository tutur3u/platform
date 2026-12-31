import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { diskAdmission } from './resources-disk-admission';
import { diskGate, resourceDiskStatus } from './resources-disk-gate';
import { macCapacity } from './resources-macos-capacity';

const GiB = 1024 ** 3;
const probe =
  (free: number, available?: number | null, inodes = 50) =>
  async () => ({
    path: '/job',
    device: 1,
    totalBytes: 500 * GiB,
    freeBytes: free * GiB,
    freePercent: free / 5,
    usedBytes: (500 - free) * GiB,
    inodeFreePercent: inodes,
    inodesFree: inodes,
    inodesTotal: 100,
    ...(available === undefined
      ? {}
      : { importantBytes: available === null ? null : available * GiB }),
  });

describe('macOS resource admission', () => {
  it.each([
    [15, 50, true],
    [14.99, 96, false],
    [20, 49.99, false],
    [20, null, false],
    [50, null, true],
    [20, undefined, false],
  ] as const)(
    'checks %s GiB free and %s GiB available',
    async (free, available, expected) => {
      expect((await diskGate('/job', {}, probe(free, available))).admit).toBe(
        expected
      );
    }
  );

  it('reports both capacities and checks declared writes again before launch', async () => {
    const env = { TTR_RESOURCES_WRITE_GIB: '7.5' };
    expect(
      await resourceDiskStatus('/job', env, undefined, probe(20.5, 96))
    ).toMatchObject({
      admit: true,
      freeGiB: 20.5,
      availableGiB: 96,
      physicalFloorGiB: 20.5,
    });
    expect((await diskGate('/job', env, probe(20, 96))).admit).toBe(false);
    expect(
      (
        await diskGate(
          '/job',
          { TTR_RESOURCES_WRITE_GIB: '60' },
          probe(55, null)
        )
      ).admit
    ).toBe(false);
    expect(
      (await diskGate('/job', { TTR_RESOURCES_WRITE_GIB: '60' }, probe(55)))
        .admit
    ).toBe(true);
  });

  it('keeps storage byte, percentage and inode limits physical', async () => {
    expect(
      (await diskGate('/job', { TTR_STORAGE_MIN_FREE: '25GiB' }, probe(20, 96)))
        .admit
    ).toBe(false);
    expect(
      (
        await diskGate(
          '/job',
          { TTR_STORAGE_MIN_FREE_PERCENT: '5' },
          probe(20, 96)
        )
      ).admit
    ).toBe(false);
    expect((await diskGate('/job', {}, probe(20, 96, 4))).admit).toBe(false);
  });

  it.each(['-1', 'NaN', 'Infinity', '', '1e300'])(
    'rejects invalid estimates %s',
    async (raw) => {
      expect(
        await diskGate(
          '/job',
          { TTR_RESOURCES_WRITE_GIB: raw },
          probe(100, 120)
        )
      ).toMatchObject({
        admit: false,
        unknown: true,
      });
    }
  );

  it('recovers from a legacy 100 GiB latch without reclaiming physical files', async () => {
    const home = await mkdtemp(join(tmpdir(), 'disk-mac-'));
    try {
      const reclaim = vi.fn(async () => ({ result: null, note: null }));
      const options = {
        cwd: '/job',
        env: { TTR_STORAGE_HOME: home },
        reclaim,
        holds: async () => [],
        suggestions: async () => [],
      };
      expect(
        (await diskAdmission({ ...options, probe: probe(20, null) })).refuse
      ).toBe(true);
      reclaim.mockClear();
      expect(
        (await diskAdmission({ ...options, probe: probe(20, 96) })).refuse
      ).toBe(false);
      expect(
        (await diskAdmission({ ...options, probe: probe(14, 96) })).refuse
      ).toBe(true);
      expect(reclaim).not.toHaveBeenCalled();
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === 'darwin')(
    'reads the actual job volume using Foundation',
    async () => {
      const result = await macCapacity(tmpdir(), Number.MAX_SAFE_INTEGER);
      expect(result.importantBytes).toBeGreaterThan(0);
    }
  );
});
