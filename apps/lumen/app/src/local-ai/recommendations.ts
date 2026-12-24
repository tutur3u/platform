import { GEMMA } from '../embeddings/gemma-config';
import { type Disk, freeFor, hasDiskFor, ollamaMissing } from './download-check';
import type { Machine } from './machine';
import { memoryNeeded, memoryPeak, SHORT_CONTEXT } from './memory-fit';
import { RECOMMENDED_MODELS, type RecommendedModel } from './recommended-models';
import type { RuntimeId } from './runtime-artifacts';

/** Generate and Ask share a model unless the person says otherwise. */
export type RecommendedJob = 'write' | 'related';

export interface ModelPick extends Omit<RecommendedModel, 'ollama' | 'lmstudio'> {
  id: string;
  sizeBytes: number;
}

export interface Picks { best?: ModelPick; lighter?: ModelPick; /** As good, but slow to start. */ slow?: ModelPick; /** Why there is nothing to recommend. */ none?: 'disk' | 'memory' }

/** What the choice depends on. Free memory is left out on purpose. */
type Specs = Pick<Machine, 'platform' | 'arch' | 'memoryBytes' | 'usableBytes'> & Disk;

/** Without Apple's shared memory an old Mac answers from its processor alone, so only small models are pleasant. */
const INTEL_MAC_BYTES = 5_000_000_000;

function build(model: RecommendedModel, runtime: RuntimeId): ModelPick | undefined {
  const found = model[runtime];
  if (!found) return;
  const { ollama: _, lmstudio: __, ...rest } = model;
  return { ...rest, id: found[0], sizeBytes: found[1] };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const findPick = (runtime: RuntimeId, id: string) =>
  RECOMMENDED_MODELS.map((item) => build(item, runtime)).find((item) => item && same(item.id, id));

/** Memory measured in our own test, for either app's build of a model. */
export const measuredFor = (id: string) =>
  RECOMMENDED_MODELS.find((item) => [item.lmstudio, item.ollama].some((found) => found && same(found[0], id)))?.test?.memory;

/**
 * The best model for a job and a lighter one. It goes by what the computer has, not by what is free
 * at this moment, so the choice stays the same while apps open and close. Loaded, a model takes at most
 * half the memory, and never more than 60% while it works. Tested models come first. A model that needs
 * a newer Ollama than `ollama`, the version that runs, is left out until it is installed.
 */
export function recommend(job: RecommendedJob, runtime: RuntimeId, machine: Specs, installed: readonly string[] = [], ollama?: string): Picks {
  const room = Math.min(machine.usableBytes, machine.memoryBytes / 2, machine.platform === 'darwin' && machine.arch !== 'arm64' ? INTEL_MAC_BYTES : Number.POSITIVE_INFINITY);
  const has = (item: ModelPick) => installed.some((id) => same(id, item.id));
  const all = RECOMMENDED_MODELS.filter((item) => !item.problem && item.jobs.includes('embeddings') === (job === 'related')).flatMap((item) => build(item, runtime) ?? [])
    .filter((item) => has(item) || !ollamaMissing(runtime, item.id, ollama));
  const suits = all.filter((item) => {
    if (machine.memoryBytes < (item.computerGb ?? 0) * 1024 ** 3) return false;
    const need = { sizeBytes: item.sizeBytes, kind: job === 'related' ? 'embedding' as const : 'chat' as const, measured: item.test?.memory };
    const context = item.context ?? SHORT_CONTEXT, beside = job === 'related' ? 0 : GEMMA.artifact.bytes;
    return memoryNeeded(need, context) + beside <= room && memoryPeak(need, context) + beside <= machine.memoryBytes * 0.6;
  }).sort((a, b) => Number(Boolean(b.test)) - Number(Boolean(a.test)));
  const stored = suits.filter((item) => has(item) || hasDiskFor(item.sizeBytes, freeFor(runtime, machine)));
  const quick = stored.filter((item) => !item.slow), best = quick[0], slow = stored.find((item) => item.slow);
  if (!best) return { none: suits.length ? 'disk' : 'memory' };
  const lighter = quick.find((item) => job === 'related' ? item !== best : item.sizeBytes <= best.sizeBytes * 0.6);
  return { best, ...(lighter ? { lighter } : {}), ...(slow ? { slow } : {}) };
}

/** Of 44 questions, fewer than this many between two models is chance. */
const CLEARLY_BETTER = 3;

/** The best pick, when our own test shows it is clearly better than the tested model in use. Never a guess. */
export function betterThan(current: Pick<RecommendedModel, 'test'> | undefined, best: ModelPick | undefined) {
  if (!best?.test || !current?.test) return;
  return best.test.answers[0] / best.test.answers[1] - current.test.answers[0] / current.test.answers[1] >= CLEARLY_BETTER / 44 ? best : undefined;
}
