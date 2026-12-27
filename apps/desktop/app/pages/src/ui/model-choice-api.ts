import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { same } from '../models/alternative';
import type { ModelJob, ModelList } from '../models/types';
import type { FinderModel, Place } from '../review/types';
import { api } from './api';
import { useI18n } from './i18n';
import { modelTitle, readableModel } from './lib/local-model-list';
import { catalogQuery } from './model-catalog-api';
import { type SettingValues, useSaveSettings } from './settings-api';

/** The models that are ready now. Asking for it loads none of them. */
export const modelChoicesQuery = queryOptions({
  queryKey: ['model-choices'],
  queryFn: () => api<ModelList>('/api/models/choices'),
  refetchOnMount: 'always',
  refetchInterval: ({ state }) => state.data?.more.some((item) => item.need === 'wait') ? 2_000 : false,
});

/** The list of cloud models for a place that shows one model. Lumen goes online for it only when that model runs in the cloud. */
export const useCatalogModels = (cloud: boolean) => useQuery({ ...catalogQuery, enabled: cloud }).data?.models;

/**
 * A model's name to read, wherever it comes from. Where it runs is not known for what older versions saved.
 * `shown` are the models the place names. Without one in the cloud, only a list that is already here is read.
 */
export function useModelName(...shown: ({ place?: Place } | null | undefined)[]) {
  const catalog = useCatalogModels(shown.some((item) => item?.place === 'cloud'));
  // Only read here, so a page that shows a name does not ask every server.
  const known = useQuery({ ...modelChoicesQuery, enabled: false, refetchInterval: false }).data?.models;
  return ({ provider, model, place, name = known?.find((item) => same(item, { provider, model }))?.name }: Pick<FinderModel, 'provider' | 'model'> & { place?: Place; name?: string }) => {
    if (place !== 'cloud') return modelTitle(model, { name });
    const base = model.split('/').at(-1);
    return name ?? catalog?.find((item) => item.model === base && (item.provider === provider || model.startsWith(`${item.provider}/`)))?.name.trim() ?? readableModel(model);
  };
}

/** Saves a model for one job, or with null goes back to the one for questions. No other job's model changes. */
export function useKeepModel(job: ModelJob) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const nameOf = useModelName();
  const save = useSaveSettings();
  return useMutation({
    mutationFn: (model: FinderModel | null) => save.mutateAsync({ [`default.${job}.provider`]: model?.provider ?? null, [`default.${job}.model`]: model?.model ?? null } as SettingValues),
    onSuccess: (_, model) => {
      toast.success(model ? t('here.kept', { name: nameOf(model) }) : t('here.shared'));
      for (const queryKey of [['model-choices'], ['related', 'guidance'], ['graph', 'suggest']]) void client.invalidateQueries({ queryKey });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}
