import { readFile, statfs } from 'node:fs/promises';
import { arch, cpus, freemem, homedir, platform, totalmem } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { RuntimeId } from './runtime-artifacts';

/** What this computer can run. Read on request for its own screen: never sent anywhere, stored or logged. */
export interface Machine {
  platform: string;
  arch: string;
  chip?: string;
  cores: number;
  memoryBytes: number;
  /** Memory a model could take now, with what the system can clear at once. */
  freeBytes?: number;
  /** On a Mac: the most the system could free by pushing other apps aside. */
  reachableBytes?: number;
  /** The most a model can take in all. */
  usableBytes: number;
  diskFreeBytes?: number;
  /** Free where each app keeps its models, which can be another disk. */
  modelsFreeBytes?: Partial<Record<RuntimeId, number>>;
  /** The apps that use the most memory now. */
  apps: { name: string; bytes: number }[];
}

const GIB = 1024 ** 3;

/**
 * Apple's shared memory lets the GPU hold about 74% (13.3 of 18 GB on an M3 Pro) unless the owner set a
 * limit. Elsewhere a model runs in main memory as far as Lumen can tell. Some always stays with the system.
 */
export function usableMemory({ platform: system, arch: processor, memoryBytes }: Pick<Machine, 'platform' | 'arch' | 'memoryBytes'>, limitMb = 0) {
  const shared = system === 'darwin' && processor === 'arm64';
  const most = shared && limitMb > 0 ? limitMb * 1024 ** 2 : memoryBytes * (shared ? 0.74 : 0.7);
  return Math.round(Math.min(most, Math.max(memoryBytes - 4 * GIB, memoryBytes / 2)));
}

/**
 * What macOS can hand over at once: free pages, purgeable ones, and either the inactive pages or the whole
 * file cache, whichever is more. The two overlap and vm_stat does not say by how much, so this is the least it can be.
 */
export function parseVmStat(text: string): number | undefined {
  const { page, pages, count } = vmStat(text);
  const base = pages('free') + pages('purgeable');
  const total = Math.max(base + pages('inactive') + pages('speculative'), base + (count('File-backed pages') || 0)) * page;
  return Number.isFinite(total) ? total : undefined;
}

/**
 * The most macOS could free by compressing other apps and moving them to disk: everything but wired and already
 * compressed memory. That is slower, but it works, so less than this much free is a reason to warn, not to refuse.
 */
export function parseReachable(text: string, memoryBytes: number): number | undefined {
  const { page, pages, count } = vmStat(text);
  const total = memoryBytes - (pages('wired down') + count('Pages occupied by compressor')) * page;
  return Number.isFinite(total) ? Math.max(0, total) : undefined;
}

function vmStat(text: string) {
  const count = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(text)?.[1]);
  return { page: Number(/page size of (\d+) bytes/.exec(text)?.[1]), count, pages: (name: string) => count(`Pages ${name}`) };
}

export function parseMemInfo(text: string): number | undefined {
  const found = /^MemAvailable:\s+(\d+) kB/m.exec(text);
  return found ? Number(found[1]) * 1024 : undefined;
}

const SHOWN_APPS = 3;
const SMALLEST_APP = 300 * 1024 ** 2;

/** Adds up each app's processes from `ps -axo rss=,comm=`. A helper counts with the app that holds it. */
export function parseApps(text: string): Machine['apps'] {
  const apps = new Map<string, number>();
  for (const line of text.split('\n')) {
    const [, size, name] = /^\s*(\d+)\s+.*?\/([^/]+)\.app\//.exec(line) ?? [];
    if (size && name) apps.set(name, (apps.get(name) ?? 0) + Number(size) * 1024);
  }
  return [...apps].map(([name, bytes]) => ({ name, bytes })).filter((app) => app.bytes >= SMALLEST_APP)
    .sort((a, b) => b.bytes - a.bytes).slice(0, SHOWN_APPS);
}

async function output(command: string[]) {
  try {
    const child = Bun.spawn(command, { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', env: { LC_ALL: 'C' }, signal: AbortSignal.timeout(2_000) });
    const text = await new Response(child.stdout).text();
    return (await child.exited) === 0 ? text : '';
  } catch {
    return '';
  }
}

export async function freeMemory(): Promise<number | undefined> {
  if (platform() === 'darwin') return parseVmStat(await output(['/usr/bin/vm_stat']));
  if (platform() === 'linux') return parseMemInfo(await Bun.file('/proc/meminfo').text().catch(() => ''));
  return freemem();
}

/** What changes from moment to moment, for a page that shows it live. */
export interface MachineNow {
  memoryBytes: number;
  freeBytes?: number;
  /** The part of all processor cores in use, from 0 to 1. */
  processor?: number;
}

type Core = { times: { idle: number; user: number; nice: number; sys: number; irq: number } };

/** How busy the processor was between two readings. Nothing when no time passed. */
export function processorUse(before: readonly Core[], after: readonly Core[]): number | undefined {
  const read = (cores: readonly Core[]) => {
    let idle = 0, all = 0;
    for (const { times } of cores) {
      idle += times.idle;
      all += times.idle + times.user + times.nice + times.sys + times.irq;
    }
    return { idle, all };
  };
  const from = read(before), to = read(after);
  const all = to.all - from.all;
  return all > 0 ? Math.min(1, Math.max(0, 1 - (to.idle - from.idle) / all)) : undefined;
}

const SAMPLE_MS = 400;

export async function readMachineNow(): Promise<MachineNow> {
  const before = cpus();
  const [freeBytes] = await Promise.all([freeMemory(), Bun.sleep(SAMPLE_MS)]);
  const processor = processorUse(before, cpus());
  return { memoryBytes: totalmem(), ...(freeBytes === undefined ? {} : { freeBytes }), ...(processor === undefined ? {} : { processor }) };
}

/** Only the memory, for the check before a model is loaded. */
export async function readMemory() {
  const mac = platform() === 'darwin';
  const [pages, limit] = await Promise.all([mac ? output(['/usr/bin/vm_stat']) : '', mac ? output(['/usr/sbin/sysctl', '-n', 'iogpu.wired_limit_mb']) : '']);
  const machine = { platform: platform(), arch: arch(), memoryBytes: totalmem() };
  const freeBytes = mac ? parseVmStat(pages) : await freeMemory();
  const reachableBytes = mac ? parseReachable(pages, machine.memoryBytes) : undefined;
  return { ...machine, usableBytes: usableMemory(machine, Number(limit) || 0), ...(freeBytes === undefined ? {} : { freeBytes }), ...(reachableBytes === undefined ? {} : { reachableBytes }) };
}

const freeAt = (path: string) => statfs(path).then((disk) => disk.bavail * disk.bsize, () => undefined);

/** Where an app keeps its models. LM Studio writes a folder the person chose into its settings. */
async function modelsFolder(runtime: RuntimeId, home: string) {
  if (runtime === 'ollama') return process.env.OLLAMA_MODELS || join(home, '.ollama', 'models');
  const usual = join(home, '.lmstudio');
  try {
    const { downloadsFolder } = JSON.parse(await readFile(join(usual, 'settings.json'), 'utf8')) as { downloadsFolder?: unknown };
    if (typeof downloadsFolder === 'string' && isAbsolute(downloadsFolder)) return downloadsFolder;
  } catch { /* Not installed yet, or never changed. */ }
  return join(usual, 'models');
}

/** Free space where an app keeps its models. Before the first model that is the home folder's disk. */
export async function modelsFree(runtime: RuntimeId, home = homedir()) {
  return await freeAt(await modelsFolder(runtime, home)) ?? freeAt(home);
}

export async function readMachine(): Promise<Machine> {
  const mac = platform() === 'darwin';
  const [memory, processes, disk, ollama, lmstudio] = await Promise.all([
    readMemory(),
    mac ? output(['/bin/ps', '-axo', 'rss=,comm=']) : '',
    freeAt(homedir()),
    modelsFree('ollama'),
    modelsFree('lmstudio'),
  ]);
  const chip = cpus()[0]?.model.trim();
  return {
    ...memory, cores: cpus().length, apps: parseApps(processes),
    ...(chip ? { chip } : {}), ...(disk === undefined ? {} : { diskFreeBytes: disk }), modelsFreeBytes: { ollama, lmstudio },
  };
}
