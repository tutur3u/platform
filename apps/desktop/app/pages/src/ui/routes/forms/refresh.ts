import type { QueryClient } from '@tanstack/react-query';
import { formsKey } from './calls';

const all = new WeakMap<QueryClient, () => Promise<void>>();

/**
 * Reads the list again, one request at a time. Asked while one is under way,
 * it asks once more afterwards. The old list stays until the new one is there.
 */
export function refreshOf(client: QueryClient): () => Promise<void> {
  const known = all.get(client);
  if (known) return known;
  const queryKey = formsKey;
  let isRunning = false;
  let isAsked = false;
  const refresh = async () => {
    isAsked = true;
    if (isRunning) return;
    isRunning = true;
    try {
      while (isAsked) {
        // The page's own first request may still be on its way.
        if (client.isFetching({ queryKey }))
          await client.refetchQueries({ queryKey }, { cancelRefetch: false });
        isAsked = false;
        await client.invalidateQueries({ queryKey });
      }
    } finally {
      isRunning = false;
    }
  };
  all.set(client, refresh);
  return refresh;
}
