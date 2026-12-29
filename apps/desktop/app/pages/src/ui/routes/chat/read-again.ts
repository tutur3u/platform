import type { QueryClient } from '@tanstack/react-query';
import { onChange } from '../../this-mac';
import { chatKeys, modelsQuery } from './calls';

const [, MODELS] = modelsQuery.queryKey;

/**
 * A lock can end what Chat is waiting for, also the start of Lumen's engine.
 * The app says when it is open again, and what failed is read once more then.
 * What is there stays. The models have a watch of their own.
 */
export const readFailedAgain = (
  client: QueryClient,
  listen = onChange,
  page = globalThis.document
) => {
  const retry = () => {
    if (page?.hidden) return;
    void client.refetchQueries({
      queryKey: chatKeys.all,
      type: 'active',
      predicate: ({ queryKey, state }) =>
        state.status === 'error' && queryKey[1] !== MODELS,
    });
  };
  const stop = listen(retry);
  page?.addEventListener('visibilitychange', retry);
  return () => {
    page?.removeEventListener('visibilitychange', retry);
    stop();
  };
};
