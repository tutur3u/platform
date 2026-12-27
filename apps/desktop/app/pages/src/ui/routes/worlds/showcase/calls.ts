import { queryOptions } from '@tanstack/react-query';
import type { BoothsAnswer } from '../../../../../../src/shared/worlds/booths';
import { call } from '../../../this-mac';

/** The app itself reads the public list and checks it. This page names no address. */
export const boothsQuery = queryOptions({
  queryKey: ['worlds', 'booths'],
  queryFn: async (): Promise<BoothsAnswer> => {
    const answer = await call('worlds.booths');
    return answer.ok ? (answer.value as BoothsAnswer) : { state: 'failed' };
  },
  // Opened again, it asks again. What was there stays in sight until then.
  staleTime: 0,
  networkMode: 'always',
});
