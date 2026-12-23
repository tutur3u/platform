import { thinks } from '../llm/reply-room';
import type { FinderModel, Place } from '../review/types';
import type { ReadyModel } from './types';

const FAR: Record<Place, number> = { device: 0, network: 1, cloud: 2 };
/** The source itself has trouble, so another of its models has it too. */
const SOURCE = new Set(['key_missing', 'key_unavailable', 'provider_auth', 'provider_rate_limited', 'provider_error', 'local_unreachable', 'local_stopped', 'local_engine_missing']);
const ROOM = new Set(['model_output_limit', 'local_output_limit']);
const MEMORY = new Set(['local_memory', 'local_guard', 'local_memory_likely', 'local_load_failed']);

/** Nothing a model did, so another one does not help. */
const ELSEWHERE = new Set(['offline', 'generation_busy']);

/** Whether two choices name the same model of the same source. */
export const same = (a?: Pick<FinderModel, 'provider' | 'model'> | null, b?: Pick<FinderModel, 'provider' | 'model'> | null) =>
  Boolean(a && b && a.provider === b.provider && a.model === b.model);

/**
 * A ready model worth trying after another one failed. One that keeps the records as close as the failed one comes before
 * any that would send them further, and of those the ones that get records already come first. From a cloud only its usual or a chosen model is offered.
 */
export function alternative(models: readonly ReadyModel[], failed: FinderModel, code: string): ReadyModel | undefined {
  if (ELSEWHERE.has(code)) return undefined;
  const size = models.find((item) => same(item, failed))?.sizeBytes ?? Number.POSITIVE_INFINITY;
  const rank = (item: ReadyModel) => [
    SOURCE.has(code) && item.provider === failed.provider,
    MEMORY.has(code) && item.place === 'device' && (item.sizeBytes ?? size) >= size,
    FAR[item.place] > FAR[failed.place],
    ROOM.has(code) && thinks(item.model),
    !item.reads,
    !item.loaded && !item.first,
    item.provider !== failed.provider,
    FAR[item.place],
  ].map(Number);
  return models.filter((item) => !same(item, failed) && (item.place !== 'cloud' || item.first))
    .map((item) => ({ item, rank: rank(item) }))
    .sort((a, b) => { const at = a.rank.findIndex((value, index) => value !== b.rank[index]); return at < 0 ? 0 : a.rank[at]! - b.rank[at]!; })[0]?.item;
}
