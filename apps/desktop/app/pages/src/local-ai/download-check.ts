import { RECOMMENDED_MODELS } from './recommended-models';
import type { RuntimeId } from './runtime-artifacts';

/** Left free on the disk after a download. A small model asks for no more than its own size again. */
const DISK_LEFT = 5_000_000_000;

/** What has to be free before a download starts. */
export const diskNeeded = (sizeBytes: number) => sizeBytes + Math.min(DISK_LEFT, sizeBytes);

export interface Disk {
  /** Free where Lumen is. */
  diskFreeBytes?: number;
  /** Free where each app keeps its models, which can be another disk. */
  modelsFreeBytes?: Partial<Record<RuntimeId, number>>;
}

export const freeFor = (runtime: RuntimeId, disk: Disk) => disk.modelsFreeBytes?.[runtime] ?? disk.diskFreeBytes;

/** A disk that cannot be read stops nothing. */
export const hasDiskFor = (sizeBytes: number, freeBytes: number | undefined) => freeBytes === undefined || freeBytes >= diskNeeded(sizeBytes);

const family = (id: string) => id.toLowerCase().split(':')[0];

/** The Ollama version a model needs, where that is newer than the one Lumen installs. Every tag of the model counts. */
export const ollamaFrom = (model: string) => RECOMMENDED_MODELS.find((item) => item.ollamaFrom && item.ollama && family(item.ollama[0]) === family(model))?.ollamaFrom;

/** Whether a version is at least another one. An unknown version is not. */
export function atLeast(version: string | undefined, wanted: string) {
  const parts = (value: string) => value.split(/[-+]/)[0]!.split('.').map(Number);
  const [have, need] = [parts(version ?? '0'), parts(wanted)];
  for (let index = 0; index < need.length; index++) {
    const difference = (have[index] || 0) - need[index]!;
    if (difference) return difference > 0;
  }
  return true;
}

/** The version of Ollama to get first, or nothing when this one runs the model. */
export function ollamaMissing(runtime: RuntimeId, model: string, version: string | undefined) {
  const wanted = runtime === 'ollama' ? ollamaFrom(model) : undefined;
  return wanted && !atLeast(version, wanted) ? wanted : undefined;
}
