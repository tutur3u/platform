import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { CatalogSnapshot } from '../model-catalog/types';
import { api } from './api';

export const catalogQuery = queryOptions({
  queryKey: ['model-catalog'],
  queryFn: () => api<CatalogSnapshot>('/api/models/catalog'),
  staleTime: 60_000,
});

export function useRefreshCatalog() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api<CatalogSnapshot>('/api/models/catalog', { method: 'POST' }),
    onSuccess: (value) => { client.setQueryData(catalogQuery.queryKey, value); },
  });
}

export function usd(cost: number, language: string) {
  return new Intl.NumberFormat(language, {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(cost);
}
