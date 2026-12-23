import { execFileSync } from 'node:child_process';
import { hostname, userInfo } from 'node:os';
import { type BenchmarkComputer, COMPUTERS } from '../../src/benchmark/format';
import { Refused } from './private-files';

const run = (command: string, args: string[]) => execFileSync(command, args, { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] });

/** The kind, chip and memory in what macOS says about itself. Its name and serial number are in there too and are never read. */
export function computerIn(profile: string): BenchmarkComputer {
  const value = (label: string) => new RegExp(`^\\s*${label}: (.+)$`, 'm').exec(profile)?.[1]?.trim();
  const kind = COMPUTERS.find((item) => item === value('Model Name')), chip = value('Chip'), memory = /^(\d+) GB$/.exec(value('Memory') ?? '')?.[1];
  if (!kind || !chip || !memory) throw new Refused('computer', 'This computer could not be described. Tests of open models run on a Mac with Apple silicon.');
  return { kind, chip, memoryGb: Number(memory) };
}

export const thisComputer = () => computerIn(run('/usr/sbin/system_profiler', ['SPHardwareDataType']));

/** Texts that must never be in the results: how this computer and its account are called. */
export function privateNames(): string[] {
  const names = [hostname(), hostname().split('.')[0]!, userInfo().username];
  for (const [command, args] of [['/usr/sbin/scutil', ['--get', 'ComputerName']], ['/usr/bin/id', ['-un']], ['/usr/bin/id', ['-F']]] as const) {
    try {
      names.push(run(command, [...args]).trim());
    } catch (error) {
      // Not on this system, unless it only took too long: then a name would be missing from the check.
      if ((error as { code?: string }).code === 'ETIMEDOUT') throw new Refused('computer', 'This computer did not say its name in time. Try again.');
    }
  }
  return [...new Set(names.filter(Boolean))];
}

const UNITS: Record<string, number> = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };

/** Bytes behind a line of macOS's `footprint`, such as "phys_footprint: 12 GB". */
export function footprintIn(output: string, label: 'phys_footprint' | 'phys_footprint_peak'): number | null {
  const found = new RegExp(`^\\s*${label}: ([\\d.]+) (B|KB|MB|GB|TB)\\b`, 'm').exec(output);
  return found ? Math.round(Number(found[1]) * UNITS[found[2]!]!) : null;
}

/**
 * The memory the model server's processes take now and took at most. A server can map the model's file
 * instead of loading it, which macOS does not count. Less than the file itself is therefore not a
 * measurement, and stays empty.
 */
export function memoryOf(pids: readonly number[], fileBytes: number, read = (pid: number) => run('/usr/bin/footprint', ['-p', String(pid)])): { loadBytes: number | null; peakBytes: number | null } {
  const outputs = pids.map((pid) => { try { return read(pid); } catch { return ''; } });
  const sum = (label: 'phys_footprint' | 'phys_footprint_peak') => {
    const each = outputs.map((output) => footprintIn(output, label));
    const total = each.reduce<number>((all, bytes) => all + (bytes ?? 0), 0);
    return each.length && !each.includes(null) && total >= fileBytes ? total : null;
  };
  const loadBytes = sum('phys_footprint');
  return loadBytes === null ? { loadBytes, peakBytes: null } : { loadBytes, peakBytes: sum('phys_footprint_peak') };
}
