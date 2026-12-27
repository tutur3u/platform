import { type QueryClient, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { CatalogModel, CatalogSnapshot } from '../model-catalog/types';
import { api } from './api';
import { useI18n } from './i18n';

/** The models to choose from were gathered without the list, so they are gathered again. */
const moreChoices = (client: QueryClient) => void client.invalidateQueries({ queryKey: ['model-choices'] });

export const catalogQuery = queryOptions({
  queryKey: ['model-catalog'],
  queryFn: async ({ client }) => {
    const before = client.getQueryData<CatalogSnapshot>(['model-catalog']);
    const list = await api<CatalogSnapshot>('/api/models/catalog');
    if (list.models.length && !before?.models.length && Date.now() - list.updatedAt < 60_000) moreChoices(client);
    return list;
  },
  staleTime: 60_000,
});

export function useRefreshCatalog() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api<CatalogSnapshot>('/api/models/catalog', { method: 'POST' }),
    onSuccess: (value) => { client.setQueryData(catalogQuery.queryKey, value); moreChoices(client); },
  });
}

/** What was spent, or the least it can have been. */
export const spentText = (t: ReturnType<typeof useI18n>['t'], amount: string, { atLeast }: { atLeast?: number | null }) =>
  atLeast ? t('usage.atLeast', { amount }) : amount;

export function usd(cost: number, language: string) {
  return new Intl.NumberFormat(language, {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(cost);
}

/** A cloud provider's models that can write a record or an answer. Models for pictures or video cannot. */
export const usableModels = (catalog: CatalogSnapshot | undefined, provider: string): CatalogModel[] =>
  (catalog?.models ?? []).filter((item) => item.provider === provider && item.capabilities.includes('structured-output'));

/** What a model costs for a million tokens in and out, or nothing when the list does not say. */
export function usePrice() {
  const { t, language } = useI18n();
  return (item: Pick<CatalogModel, 'input' | 'output'>) => item.input === undefined || item.output === undefined ? ''
    : t('catalog.price', { input: usd(Number(item.input) * 1_000_000, language), output: usd(Number(item.output) * 1_000_000, language) });
}
