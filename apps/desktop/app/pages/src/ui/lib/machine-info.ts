import type { Machine, MachineNow } from '../../local-ai/machine';

/** Apple computers have one memory that the processor and the graphics chip share. */
export const sharedMemory = ({ platform, arch }: Pick<Machine, 'platform' | 'arch'>) => platform === 'darwin' && arch === 'arm64';

const SYSTEMS: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };

/** The labels of the lines that are copied. */
export interface MachineLabels { chip: string; processor: string; memory: string; most: string; free: string; use: string; disk: string }

/**
 * The text of Copy info. It names each figure it holds, so nothing else a computer says about
 * itself or its owner (its name, its apps, a path) can come along later by accident.
 */
export function machineText(labels: MachineLabels, machine: Machine, now: MachineNow | undefined, write: { size: (bytes: number) => string; disk: (bytes: number) => string; percent: (part: number) => string; cores: (n: number) => string }) {
  const free = now?.freeBytes ?? machine.freeBytes;
  return ([
    [labels.chip, machine.chip],
    [labels.processor, `${write.cores(machine.cores)}, ${machine.arch}, ${SYSTEMS[machine.platform] ?? machine.platform}`],
    [labels.memory, write.size(machine.memoryBytes)],
    [labels.most, write.size(machine.usableBytes)],
    [labels.free, free === undefined ? undefined : write.size(free)],
    [labels.use, now?.processor === undefined ? undefined : write.percent(now.processor)],
    [labels.disk, machine.diskFreeBytes === undefined ? undefined : write.disk(machine.diskFreeBytes)],
  ] as const).flatMap(([label, value]) => value ? [`${label}: ${value}`] : []).join('\n');
}
