import type { QueryClient } from '@tanstack/react-query';
import { loadIcons } from '../look/look-api';
import { askAhead } from './ahead';
import { activityQuery, memoryQuery } from './local-queries';
import { factsQuery } from './mac-api';
import { modelsQuery } from './models-calls';

/** The engine is allowed to be asleep. Never use the availability of its
 * pages alone as a reason to open it. Discard retired-session answers. */
export async function prepareLocal(
  client: QueryClient,
  current: () => boolean
) {
  const facts = await client.fetchQuery(factsQuery);
  if (!current() || !facts?.hasEngine) return;
  const reads = [client.prefetchQuery(activityQuery)];
  if (facts.engineRunning) {
    reads.push(client.prefetchQuery(memoryQuery));
    if (facts.models) reads.push(client.prefetchQuery(modelsQuery));
  }
  await Promise.all(reads);
}

/** Start together in the Settings document only, without waiting for paint. */
export async function startAhead(
  client: QueryClient,
  current: () => boolean
): Promise<void> {
  if (!current()) return;
  await Promise.allSettled([
    prepareLocal(client, current),
    askAhead(client),
    loadIcons(client),
    import('./news-pictures').then(({ loadPictures }) => loadPictures()),
  ]);
}
