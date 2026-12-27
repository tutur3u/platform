import type { CatalogModel } from '../../model-catalog/types';
import type { FinderModel, FinderProgress } from '../../review/types';

/** 1:05, or 1:02:05 from an hour on. */
export function clock(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  const two = (value: number) => String(value).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}:${two(seconds % 60)}` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(seconds % 60)}`;
}

/** Whole minutes left at the speed so far, 0 for less than one. Null until a request has shown how fast it goes. */
export function minutesLeft({ done, total, startedAt, requestAt }: FinderProgress, now: number) {
  if (!done || requestAt <= startedAt) return null;
  const ms = ((requestAt - startedAt) / done) * (total - done) - (now - requestAt);
  return ms < 60_000 ? 0 : Math.round(ms / 60_000);
}

/** A token is about three characters in English and Vietnamese together. A reply with some thinking takes about this many. */
const CHARS = 3;
const REPLY = 3_000;

/** About what a cloud model charges for a run, in dollars. Null when its price is not known. */
export function estimateCost(models: CatalogModel[] | undefined, model: Pick<FinderModel, 'provider' | 'model'>, chars: number, requests: number) {
  const rate = models?.find((item) => item.id === model.model || (item.provider === model.provider && item.model === model.model));
  return rate?.input && rate.output ? (chars / CHARS) * Number(rate.input) + requests * REPLY * Number(rate.output) : null;
}

/** How much a run would read. */
export const sizeText = (records: number) => records === 1 ? 'find.sizeOne' : 'find.size';
