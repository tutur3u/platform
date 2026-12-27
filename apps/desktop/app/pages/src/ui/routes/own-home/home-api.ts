import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect } from 'react';
import type { HomeState } from '../../../../../src/shared/home';
import { useI18n } from '../../i18n';
import { call, onChange } from '../../this-mac';

/** A row of what Home shows, or a place that it leads to. */
export type Way =
  | { what: 'event' | 'task' | 'chat'; key: string }
  | { see: 'habits' | 'website' | 'calendar' | 'tasks' | 'mira' };

async function ask(name: string, given?: Way) {
  const answer = await call(name, given);
  if (!answer.ok) throw new Error(answer.why);
  return answer.value;
}

export const homeQuery = queryOptions({
  queryKey: ['own-home'],
  queryFn: async () => (await ask('home.state')) as HomeState | null,
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
  networkMode: 'always',
});

/** Undefined until the first answer. Null: there is nobody to show it to. */
export function useHome(): HomeState | null | undefined {
  const client = useQueryClient();
  const { data, isError } = useQuery(homeQuery);
  useEffect(() => {
    const stop = onChange(() => void client.invalidateQueries(homeQuery));
    // The app asks the account at most once a minute, whoever asks for it.
    void call('home.refresh');
    return stop;
  }, [client]);
  // The app has refused, so what was known before doesn't count any more.
  return isError ? null : data;
}

/** Opens a row or a place, and says so if that did not work. */
export function useOpen(): (way: Way) => void {
  const { t } = useI18n();
  const go = useMutation({
    networkMode: 'always',
    mutationFn: (way: Way) => ask('home.open', way),
    onError: () => void toast.error(t('ownHome.failed')),
  });
  return (way) => go.mutate(way);
}
