import { queryOptions } from '@tanstack/react-query';
import type { TablePreview } from '../previews/table-types';
import { api } from './api';

/** Tables are large, so they stay in memory only while they are open and shortly after. */
export const tableQuery = (address: string) => queryOptions({
  queryKey: ['chat-file', 'table', address], staleTime: Infinity, gcTime: 30_000, retry: false,
  queryFn: ({ signal }) => api<TablePreview>(address, { signal }),
});
