import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';

/**
 * What the pages know, and how they ask. Lumen runs on this computer, so a lost network stops no request: by itself the
 * library would hold back every one, and send a press only once the network is back.
 */
export const createQueryClient = () => new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: 'always',
      // What Lumen could not get from elsewhere is asked for again. The mode above would turn this off.
      refetchOnReconnect: true,
      // A refused token or a stopped server will not fix itself by asking again.
      retry: (count, error) => !(error instanceof ApiError && ['unauthorized', 'offline'].includes(error.code)) && count < 1,
      refetchOnWindowFocus: false,
      staleTime: 5_000,
    },
    mutations: { networkMode: 'always' },
  },
});
