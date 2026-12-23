/**
 * The desktop app sends `ahead` with every page it loads before the person has
 * looked at it. It is only a hint to do less, so nothing trusts it. The
 * gateway drops client headers that start with `x-tuturuuu-`.
 */
export const PAGE_LOAD_HEADER = 'tuturuuu-load';

/** Whether the request is for a page that nobody has seen yet. */
export function isLoadedAhead(headers?: Pick<Headers, 'get'>) {
  return headers?.get(PAGE_LOAD_HEADER) === 'ahead';
}
