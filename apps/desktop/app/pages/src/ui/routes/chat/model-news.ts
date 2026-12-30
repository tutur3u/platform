import type { QueryClient } from '@tanstack/react-query';
import { onChange } from '../../this-mac';
import { modelsQuery, preferredQuery } from './calls';

/**
 * Settings can cover Chat or replace it. On returning to an already cached
 * list, catch up with choices made while nobody was listening. Other events
 * (including appearance changes) use the same signal, so group them.
 */
export function watchModels(
  client: QueryClient,
  page: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & {
    readonly hidden: boolean;
  },
  listen = onChange,
  delay = 300
) {
  const match = { queryKey: preferredQuery.queryKey, exact: true };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = client.getQueryData(match.queryKey) !== undefined;
  const refresh = () => {
    if (!dirty || page.hidden) return;
    dirty = false;
    // Even a first read (without cached data) may predate the change.
    // Its late answer must never replace a newer choice.
    void client.cancelQueries(match);
    void client.invalidateQueries(match);
  };
  const schedule = () => {
    clearTimeout(timer);
    if (dirty && !page.hidden) timer = setTimeout(refresh, delay);
  };
  const stop = listen(() => {
    // Never turn a settings notification into a provider request.
    const discovery = { queryKey: modelsQuery.queryKey, exact: true };
    void client.cancelQueries(discovery);
    void client.invalidateQueries({ ...discovery, refetchType: 'none' });
    dirty = true;
    schedule();
  });
  page.addEventListener('visibilitychange', schedule);
  schedule();
  return () => {
    clearTimeout(timer);
    if (dirty) void client.cancelQueries(match);
    stop();
    page.removeEventListener('visibilitychange', schedule);
  };
}
