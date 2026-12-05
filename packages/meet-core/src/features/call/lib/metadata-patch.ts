/**
 * Keys that name or reach an object's prototype. A metadata patch carrying
 * one is refused at the request boundary and skipped by the merge, so
 * client-supplied keys can never swap or shadow the merged object's prototype.
 */
export function isReservedMetadataKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

/**
 * Merges top-level `patch` keys into `stored`; a null value removes its key.
 * The merge runs on a Map so no client key is ever written as a property of
 * a prototype-bearing object; `Object.fromEntries` then defines every entry
 * as an own data property.
 */
export function mergeMetadataPatch(
  stored: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const merged = new Map<string, unknown>(Object.entries(stored));
  for (const [key, value] of Object.entries(patch)) {
    if (isReservedMetadataKey(key)) continue;
    if (value === null) merged.delete(key);
    else merged.set(key, value);
  }
  return Object.fromEntries(merged);
}
