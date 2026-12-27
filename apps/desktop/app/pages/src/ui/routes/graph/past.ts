import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { RelationshipFrame } from '../../../data/relationship-history';
import type { RecordData } from '../../../domain/fields';
import type { Collection } from '../../types';
import { call, KEY, wholeKey } from './calls';
import { isGone } from './words';

/** The graph at a moment. Without one it only says when the history begins. */
export const pastQuery = (at?: number, since?: number, collection?: string) =>
  queryOptions({
    queryKey: [KEY, 'past', at, since, at === undefined ? '' : collection],
    queryFn: () =>
      call<RelationshipFrame>(
        'past',
        at === undefined
          ? {}
          : {
              at,
              ...(since !== undefined && { since }),
              ...(collection && { collection }),
            }
      ),
    // Another moment keeps the last one in place until it is there. The present never stands in for it.
    placeholderData: (previous, query) =>
      query?.queryKey[2] === undefined ? undefined : previous,
  });

export interface PastRecord {
  collection: Pick<Collection, 'id' | 'name' | 'kind' | 'fields'>;
  data: RecordData;
  synthetic: boolean;
}
export const recordAtQuery = (id: string, at: number) =>
  queryOptions({
    queryKey: [KEY, 'recordAt', id, at],
    queryFn: () => call<PastRecord>('recordAt', { id, at }),
  });

/** Which moment the map shows, and since when changes are marked. Without a moment it is now. */
export function usePast(collection: string) {
  const [present] = useState(Date.now);
  const [at, setAt] = useState<number>();
  const [since, setSince] = useState<number>();
  const query = useQuery(
    pastQuery(
      at ?? (since === undefined ? undefined : present),
      since,
      collection
    )
  );
  const client = useQueryClient();
  const isOver = isGone(query.error);
  useEffect(() => {
    // The map of now hears of it too, and goes away with everything else.
    if (isOver) void client.invalidateQueries({ queryKey: wholeKey });
  }, [client, isOver]);
  return { query, present, at, since, setAt, setSince };
}

/** The moment that a record of this frame is from. One that is gone since then is only in the earlier one. */
export const momentOf = (frame: RelationshipFrame, id: string): number =>
  frame.baseline?.ids.includes(id) ? frame.baseline.at : frame.at;
