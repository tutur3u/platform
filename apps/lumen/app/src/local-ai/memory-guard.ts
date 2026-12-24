import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { isLoopbackBaseURL, leastFor } from './catalog';
import type { MemoryEstimate } from './lms-command';
import type { Machine } from './machine';
import { memoryNeeded } from './memory-fit';
import { measuredFor } from './recommendations';

/** How careful Lumen is before it asks LM Studio or Ollama to load a model. */
export const GUARD_LEVELS = ['off', 'relaxed', 'balanced', 'strict', 'custom'] as const;
export type GuardLevel = (typeof GUARD_LEVELS)[number];

export interface Guard {
  level: GuardLevel;
  customBytes: number | null;
  /** The most a model may take now. Null when nothing is checked. */
  limitBytes: number | null;
  /** Balanced on a Mac: above this a model still loads, but other apps have to make room. Null when that does not apply. */
  tightBytes: number | null;
}

export type MemoryNow = Pick<Machine, 'platform' | 'arch' | 'memoryBytes' | 'usableBytes' | 'freeBytes' | 'reachableBytes'>;

/** One model about to be loaded. */
export interface Load {
  model: string;
  sizeBytes?: number;
  kind?: 'chat' | 'embedding';
  context: number;
  contextBytes?: number;
  /** The engine's own estimate, where it gives one. */
  estimate?: () => Promise<MemoryEstimate | undefined>;
}

export interface Need {
  bytes: number;
  source: 'engine' | 'measured' | 'estimate';
  /** The least it takes for certain. A rough estimate alone never stops a model. */
  surely: number;
  /** The engine said its own limit would refuse it. */
  refused?: boolean;
}

const LEVEL = 'local.guard';
const CUSTOM = 'local.guardBytes';
const GIB = 1024 ** 3;
const SMALLEST = GIB / 2;

/** What Strict keeps for other apps. */
const kept = (memoryBytes: number) => Math.max(2 * GIB, memoryBytes / 8);

export function guardLimit(level: GuardLevel, customBytes: number | null, machine: Omit<MemoryNow, 'platform' | 'arch'> | undefined): number | null {
  if (level === 'off') return null;
  if (level === 'custom') return customBytes;
  if (!machine) return null;
  if (level === 'relaxed') return machine.usableBytes;
  const free = Math.min(machine.usableBytes, machine.freeBytes ?? machine.usableBytes);
  if (level === 'strict') return Math.round(Math.max(0, free - kept(machine.memoryBytes)));
  // macOS makes room by itself, so what is free this moment does not say that a model cannot run.
  return Math.round(Math.max(free, Math.min(machine.usableBytes, machine.reachableBytes ?? 0)));
}

/** What fits without other apps having to make room, where that is less than the limit. */
export function tightFrom(level: GuardLevel, machine: MemoryNow | undefined, limit: number | null): number | null {
  if (level !== 'balanced' || limit === null || machine?.freeBytes === undefined) return null;
  const free = Math.round(Math.min(machine.usableBytes, machine.freeBytes));
  return free < limit ? free : null;
}

/** Memory a model needs: the engine's figure first, then our own measurement, then a rough estimate. */
export async function memoryFor(load: Load): Promise<Need | undefined> {
  const said = await load.estimate?.().catch(() => undefined);
  if (said) return { bytes: said.bytes, surely: said.bytes, source: 'engine', ...(said.allowed ? {} : { refused: true }) };
  const measured = measuredFor(load.model);
  if (measured?.context === load.context) return { bytes: measured.loadBytes, surely: measured.loadBytes, source: 'measured' };
  if (!load.sizeBytes) return;
  const bytes = memoryNeeded({ sizeBytes: load.sizeBytes, kind: load.kind, contextBytes: load.contextBytes, leastBytes: leastFor(load.model) }, load.context);
  return { bytes, surely: load.sizeBytes, source: 'estimate' };
}

export const fits = (need: Need | undefined, limit: number | null) => !need || limit === null || (!need.refused && need.surely <= limit);

/** Checked before each load on this computer, so a model that would slow everything down is refused first. */
export class MemoryGuard {
  constructor(private readonly store: Store, private readonly machine: () => Promise<MemoryNow | undefined>) {}

  memory() {
    return this.machine().catch(() => undefined);
  }

  /** A server on another computer has memory Lumen cannot see. */
  on(baseURL: string) {
    return this.saved().level !== 'off' && isLoopbackBaseURL(baseURL);
  }

  private saved() {
    const level = GUARD_LEVELS.find((item) => item === this.store.getSetting(LEVEL)) ?? 'balanced';
    return { level, customBytes: Number(this.store.getSetting(CUSTOM)) || null };
  }

  async read(): Promise<Guard> {
    const { level, customBytes } = this.saved();
    const machine = level === 'off' || level === 'custom' ? undefined : await this.memory();
    const limitBytes = guardLimit(level, customBytes, machine);
    return { level, customBytes, limitBytes, tightBytes: tightFrom(level, machine, limitBytes) };
  }

  save(value: { level?: unknown; customBytes?: unknown }) {
    const level = GUARD_LEVELS.find((item) => item === value.level);
    const bytes = value.customBytes;
    const given = bytes !== undefined && bytes !== null;
    if (!level || (given && (!Number.isSafeInteger(bytes) || (bytes as number) < SMALLEST)) || (level === 'custom' && !given)) throw new LumenError('invalid_request');
    this.store.db.transaction(() => {
      this.store.setSetting(LEVEL, level);
      // The amount is kept while another level is in use.
      if (given) this.store.setSetting(CUSTOM, String(bytes));
    })();
    return this.read();
  }

  /** Refuses a load that is over the limit. With `easily`, also one that other apps would have to make room for. */
  async allow(baseURL: string, load: Load, easily = false) {
    if (!this.on(baseURL)) return;
    const { limitBytes, tightBytes } = await this.read();
    const limit = easily && tightBytes !== null ? tightBytes : limitBytes;
    if (limit !== null && !fits(await memoryFor(load), limit)) throw new LumenError('local_guard', 409);
  }
}
