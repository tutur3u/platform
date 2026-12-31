import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useLayoutEffect, useState } from 'react';
import type { HomeState } from '../../../../../src/shared/home';
import { useI18n } from '../../i18n';
import { call, onChange, onClear } from '../../this-mac';

/** A row of what Home shows, or a place that it leads to. */
export type Way =
  | { what: 'event' | 'task' | 'chat' | 'list'; key: string }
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
  const [epoch, reset] = useState(0);
  const [waiting, wait] = useState(false);
  const { data, isError } = useQuery({
    ...homeQuery, queryKey: [...homeQuery.queryKey, String(epoch)],
    enabled: !waiting, gcTime: 0,
  });
  useLayoutEffect(() => {
    const clear = onClear(() => {
      wait(true);
      reset(previous => previous + 1);
      void client.cancelQueries({ queryKey: homeQuery.queryKey });
      client.removeQueries({ queryKey: homeQuery.queryKey });
    });
    const stop = onChange(() => {
      wait(false);
      void client.invalidateQueries({ queryKey: homeQuery.queryKey });
    });
    // The app asks the account at most once a minute, whoever asks for it.
    void call('home.refresh');
    return () => { clear(); stop(); };
  }, [client]);
  // The app has refused, so what was known before doesn't count any more.
  return waiting ? undefined : isError ? null : data;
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

/** A click on "Try again". An account is asked anew, and this Mac is read anew. */
export function useAskAgain(): () => void {
  const { t } = useI18n();
  const again = useAgain();
  const go = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      await ask('home.again');
      await again();
    },
    onError: () => void toast.error(t('ownHome.didNotLoad')),
  });
  return () => go.mutate();
}

/** Asks for all of Home again, after something here was changed or failed. */
export function useAgain(): () => Promise<void> {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: homeQuery.queryKey });
}
