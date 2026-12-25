import { useQuery } from '@tanstack/react-query';
import type { FinderModel, Place } from '../../review/types';
import { localStatusQuery } from './model-picker';

/** Where each of these models runs, for the words on a page. LM Studio can be linked with another computer that does its work. */
export function useRuns(...shown: (Pick<FinderModel, 'provider' | 'place'> | null | undefined)[]) {
  const asked = shown.some((item) => item?.provider === 'lmstudio' && item.place === 'device');
  const linked = useQuery({ ...localStatusQuery('lmstudio'), enabled: asked }).data?.linked;
  return ({ provider, place }: Pick<FinderModel, 'provider' | 'place'>): Place | 'linked' => linked && provider === 'lmstudio' && place === 'device' ? 'linked' : place;
}
