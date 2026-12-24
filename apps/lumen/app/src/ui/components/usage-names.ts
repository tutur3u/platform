import type { Insights } from '../../insights/types';
import { isFree } from '../../insights/free';
import type { UsageDimension, UsageOperation } from '../../usage/types';
import { useI18n } from '../i18n';
import { MODEL_SOURCES } from '../lib/model-sources';
import { useModelName } from '../model-choice-api';

const OPERATIONS: readonly string[] = ['generate', 'ask', 'embed', 'process', 'ingest'] satisfies UsageOperation[];

/** Names people know for what usage counts by: a model, a provider, a feature, a dataset or a context. */
export function useUsageNames(data: Pick<Insights, 'modelProviders' | 'names' | 'datasets'>) {
  const { t } = useI18n();
  const cloud = (model: string) => data.modelProviders[model]?.find((provider) => !isFree(provider));
  const nameOf = useModelName(Object.keys(data.modelProviders).some(cloud) ? { place: 'cloud' } : undefined);
  const model = (id: string) => {
    const provider = cloud(id);
    return provider ? nameOf({ provider, model: id, place: 'cloud' }) : nameOf({ provider: data.modelProviders[id]?.[0] ?? '', model: id });
  };
  return {
    /** It never left this computer, so it cost nothing. */
    free: (dimension: UsageDimension, id: string) => dimension === 'models' ? Boolean(data.modelProviders[id]?.length) && !cloud(id) : dimension === 'providers' && isFree(id),
    name: (dimension: UsageDimension, id: string) => {
      if (dimension === 'models') return model(id);
      if (dimension === 'providers') return id === 'builtin' ? t('insights.providerBuiltin') : id === 'sample' ? t('insights.providerSample') : MODEL_SOURCES.find((item) => item.id === id)?.label ?? id;
      if (dimension === 'operations') return OPERATIONS.includes(id) ? t(`insights.operation.${id as UsageOperation}`) : id;
      if (dimension === 'datasets') return data.datasets.find((item) => item.id === id)?.name ?? id;
      return data.names.lenses[id] ?? id;
    },
  };
}
