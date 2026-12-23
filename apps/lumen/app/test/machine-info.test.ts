import { describe, expect, test } from 'bun:test';
import { type Machine, processorUse, readMachineNow } from '../src/local-ai/machine';
import { machineText, sharedMemory } from '../src/ui/lib/machine-info';

const core = (idle: number, user: number) => ({ times: { idle, user, nice: 0, sys: 0, irq: 0 } });
const labels = { chip: 'Chip', processor: 'Processor', memory: 'Memory', most: 'GPU limit', free: 'Free', use: 'Use', disk: 'Disk' };
const write = { size: (n: number) => `${n} B`, disk: (n: number) => `${n} b`, percent: (n: number) => `${n * 100}%`, cores: (n: number) => `${n} cores` };
const machine: Machine = { platform: 'darwin', arch: 'arm64', chip: 'Apple M9', cores: 8, memoryBytes: 100, usableBytes: 74, freeBytes: 40, diskFreeBytes: 500, apps: [{ name: 'Secret Project', bytes: 9 }] };

describe('processor use', () => {
  test('is the busy part of the time between two readings', () => {
    expect(processorUse([core(100, 100), core(0, 0)], [core(150, 150), core(100, 0)])).toBe(0.25);
    expect(processorUse([core(0, 0)], [core(0, 10)])).toBe(1);
  });
  test('is unknown when no time passed, and never outside 0 to 1', () => {
    expect(processorUse([core(5, 5)], [core(5, 5)])).toBeUndefined();
    expect(processorUse([core(10, 0)], [core(5, 10)])).toBe(1);
  });
  test('is read from this computer', async () => {
    const now = await readMachineNow();
    expect(now.memoryBytes).toBeGreaterThan(0);
    if (now.processor !== undefined) expect(now.processor >= 0 && now.processor <= 1).toBe(true);
    expect(Object.keys(now).every((key) => ['memoryBytes', 'freeBytes', 'processor'].includes(key))).toBe(true);
  });
});

describe('Copy info', () => {
  test('holds the figures, with the newest free memory', () => {
    expect(machineText(labels, machine, { memoryBytes: 100, freeBytes: 30, processor: 0.5 }, write).split('\n')).toEqual([
      'Chip: Apple M9', 'Processor: 8 cores, arm64, macOS', 'Memory: 100 B', 'GPU limit: 74 B', 'Free: 30 B', 'Use: 50%', 'Disk: 500 b',
    ]);
  });
  test('leaves out app names and anything added to the machine later', () => {
    const more = { ...machine, hostname: 'mira-laptop', serial: 'C02XYZ', home: '/Users/mira' } as Machine;
    const text = machineText(labels, more, undefined, write);
    for (const word of ['Secret Project', 'mira', 'C02XYZ', '/Users']) expect(text).not.toContain(word);
    expect(text).toContain('Free: 40 B');
    expect(text).not.toContain('Use:');
  });
  test('only Apple chips share their memory', () => {
    expect(sharedMemory({ platform: 'darwin', arch: 'arm64' })).toBe(true);
    expect(sharedMemory({ platform: 'darwin', arch: 'x64' })).toBe(false);
    expect(sharedMemory({ platform: 'linux', arch: 'arm64' })).toBe(false);
  });
});
