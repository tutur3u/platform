import { useQueryClient } from '@tanstack/react-query';
import { isDefaultCollection } from '../../domain/templates';
import { api, ApiError } from '../api';
import type { Collection, Field } from '../types';
import { SWITCHES } from '../../switches';

/** Whether a field or an option can be added to it in place. Built-in datasets keep theirs. */
export const canGrow = (collection: Pick<Collection, 'id' | 'kind'>) => SWITCHES.growInPlace && collection.kind === 'dataset' && !isDefaultCollection(collection.id);

/** Adds an option or a field to a dataset as it is now, not as this page last saw it. Only the new one is sent. */
export function useGrowDataset() {
  const client = useQueryClient();
  const add = async <T,>(path: string, body: unknown) => {
    if (!SWITCHES.growInPlace) throw new ApiError('not_found');
    const added = await api<T>(`/api/collections/${path}`, { method: 'POST', body });
    await client.invalidateQueries({ queryKey: ['collections'] });
    return added;
  };
  return {
    option: async (id: string, key: string, name: string) => (await add<{ option: string }>(`${id}/fields/${key}/options`, { name })).option,
    field: (id: string, field: Omit<Field, 'key'>) => add<Field>(`${id}/fields`, field),
  };
}
