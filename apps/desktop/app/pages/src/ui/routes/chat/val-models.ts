import { queryOptions } from '@tanstack/react-query';
import { CHANNEL } from '../../../../../src/shared/news/entries';
import type { ValCatalogue } from '../../../../../src/shared/val/actions';
import { valState } from '../../app/val-calls';
import type { Model } from './types';

/** How Chat names RMIT Val among the services. The engine doesn't know it. */
export const VAL = 'rmit-val';

/** The models that the person's own Val key may use, or none. The list is kept on this Mac, so asking for it sends nothing. */
export const valModelsQuery = queryOptions({
  queryKey: ['chat-page', 'val-catalogue'],
  queryFn: () => valState<ValCatalogue>('val.catalogue'),
  // Elsewhere the app gives Chat no way to Val, so it offers none of its models.
  enabled: CHANNEL === 'dev',
  retry: false,
  gcTime: 0,
});

export const valModels = (list: ValCatalogue | null | undefined): Model[] =>
  (list?.ids ?? []).map((model) => ({
    provider: VAL,
    label: 'RMIT Val',
    model,
    name: model,
    place: 'cloud',
  }));
