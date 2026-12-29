import { join } from 'node:path';
import { parseDurationSeconds } from './devbox-duration';
import {
  atomicJson,
  type ResourceConfig,
  readResourceConfig,
} from './resources-config';
import {
  type DiskBands,
  defaultDiskBands,
  minimumLowGiB,
  normalizeDiskBands,
} from './resources-disk-bands';
import { withAdmission } from './resources-slots';

export const diskCommandOptions = [
  '--on',
  '--off',
  '--bands',
  '--max-wait',
  '--json',
];

const usage =
  'Use ttr resources disk [--on | --off | --bands FULL,LOW,RESUME] [--max-wait 4h] [--json].';

/** Undefined means: show the setting, change nothing. */
export function parseDiskCommand(
  options: string[],
  current: DiskBands | undefined
): { bands: DiskBands | null } | undefined {
  let bands: DiskBands | null | undefined;
  let maxWaitMinutes: number | undefined;
  let modes = 0;
  for (let i = 1; i < options.length; i++) {
    const option = options[i]!;
    if (['--json', '--no-update-check'].includes(option)) continue;
    if (option === '--on') {
      modes++;
      bands = { ...defaultDiskBands };
    } else if (option === '--off') {
      modes++;
      bands = null;
    } else if (option === '--bands') {
      modes++;
      const levels = (options[++i] ?? '').split(',').map(Number);
      const [fullGiB, lowGiB, resumeGiB] = levels;
      if (
        levels.length !== 3 ||
        levels.some((level) => !Number.isFinite(level)) ||
        lowGiB! < minimumLowGiB ||
        resumeGiB! < lowGiB! + 1 ||
        fullGiB! < resumeGiB!
      )
        throw new Error(
          `--bands needs FULL,LOW,RESUME in GiB, such as 35,15,18. LOW is at least ${minimumLowGiB}, RESUME at least LOW + 1, and FULL at least RESUME.`
        );
      bands = {
        ...(current ?? defaultDiskBands),
        fullGiB: fullGiB!,
        lowGiB: lowGiB!,
        resumeGiB: resumeGiB!,
      };
    } else if (option === '--max-wait') {
      const seconds = parseDurationSeconds(options[++i]);
      if (!seconds) throw new Error(`Missing value for --max-wait. ${usage}`);
      maxWaitMinutes = seconds / 60;
    } else throw new Error(`Unknown disk option: ${option}. ${usage}`);
  }
  if (modes > 1) throw new Error(`Choose one mode. ${usage}`);
  if (maxWaitMinutes !== undefined) {
    if (bands === null)
      throw new Error(`--max-wait needs disk levels. ${usage}`);
    const base = bands ?? current;
    if (!base)
      throw new Error('Switch the disk levels on first: --on --max-wait 4h.');
    bands = { ...base, maxWaitMinutes };
  }
  if (bands === undefined) return undefined;
  return {
    bands: bands && normalizeDiskBands(bands, (text) => failOn(text))!,
  };
}
function failOn(text: string): never {
  throw new Error(text);
}

export function describeDiskBands(bands: DiskBands | undefined) {
  if (!bands)
    return 'Disk levels are off: heavy commands are refused below the admission floor.';
  return [
    `Disk levels are on for this machine:`,
    `  ${bands.fullGiB} GiB free or more: normal`,
    `  ${bands.lowGiB} to ${bands.fullGiB} GiB: one heavy job at a time, at low priority`,
    `  below ${bands.lowGiB} GiB: heavy jobs wait, start again at ${bands.resumeGiB} GiB and give up after ${Math.round(bands.maxWaitMinutes)} minutes`,
  ].join('\n');
}

export async function runDiskCommand(home: string, options: string[]) {
  let config: ResourceConfig | undefined = await readResourceConfig(home);
  const change = parseDiskCommand(options, config?.diskBands);
  if (change)
    config = await withAdmission(home, async () => {
      const latest = await readResourceConfig(home);
      if (!latest) throw new Error('Run ttr resources setup first.');
      const { diskBands: _previous, ...rest } = latest;
      const next: ResourceConfig = change.bands
        ? { ...rest, diskBands: change.bands }
        : rest;
      await atomicJson(join(home, 'config.json'), next);
      return next;
    });
  process.stdout.write(
    options.includes('--json')
      ? `${JSON.stringify({ diskBands: config?.diskBands ?? null }, null, 2)}\n`
      : `${describeDiskBands(config?.diskBands)}\n`
  );
}
