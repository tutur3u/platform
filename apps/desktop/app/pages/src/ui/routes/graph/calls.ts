import { queryOptions } from '@tanstack/react-query';
import { ApiError } from '../../api';
import type { DirectEdge } from '../../lib/graph-relationships';
import { call as callMac } from '../../this-mac';
import type { Collection, Graph, RecordLinks, StoredRecord } from '../../types';

/** Asks the main process. The names and their values are fixed there, and all of them only read. */
export async function call<Value>(
  name: string,
  values: object = {}
): Promise<Value> {
  const answer = await callMac(`graph.${name}`, values);
  if (!answer.ok) throw new ApiError('not_done');
  const { value, code } = answer.value as { value: Value; code?: string };
  if (code !== undefined) throw new ApiError(code);
  return value;
}

export interface WholeGraph {
  collections: Collection[];
  graph: Graph;
  direct: DirectEdge[];
}

export const KEY = 'graph-page';
export const graphKeys = { all: [KEY] as const };

/** Every whole graph that was read. */
export const wholeKey = [KEY, 'whole'] as const;

/** A graph without its direct links would look finished and be wrong, so all three come together or none. */
export const wholeQuery = (collection?: string) =>
  queryOptions({
    queryKey: [...wholeKey, collection ?? ''],
    queryFn: async (): Promise<WholeGraph> => {
      const values = collection ? { collection } : {};
      const [collections, graph, { edges }] = await Promise.all([
        call<Collection[]>('collections'),
        call<Graph>('map', values),
        call<{ edges: DirectEdge[] }>('edges', values),
      ]);
      return { collections, graph, direct: edges };
    },
    // Another dataset keeps the map in place until it is there.
    placeholderData: (previous: WholeGraph | undefined) => previous,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });

/** Which record is the person. Without an answer the map is the same, only without that word. */
export const youQuery = queryOptions({
  queryKey: [KEY, 'you'],
  queryFn: async () => {
    const { record } = await call<{ record: { id: string } | null }>('you');
    return record?.id ?? null;
  },
  refetchOnMount: 'always',
});

export type Flow = { source: string; target: string; count: number };
/** How many links join two datasets, the most first. */
export const flowsQuery = queryOptions({
  queryKey: [KEY, 'flows'],
  queryFn: async () => (await call<{ flows: Flow[] }>('flows')).flows,
  refetchOnMount: 'always',
});

export interface WholeRecord {
  record: StoredRecord;
  links: RecordLinks;
}
export const recordQuery = (id: string) =>
  queryOptions({
    queryKey: [KEY, 'record', id],
    queryFn: async (): Promise<WholeRecord> => {
      const [record, links] = await Promise.all([
        call<StoredRecord>('record', { id }),
        call<RecordLinks>('links', { id }),
      ]);
      return { record, links };
    },
    refetchOnMount: 'always',
  });
