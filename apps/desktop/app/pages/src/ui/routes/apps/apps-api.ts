import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type {
  AppsCall,
  AppsCalls,
  AppsState,
} from '../../../../../src/shared/apps/calls';
import type { AppId, OpenId } from '../../../../../src/shared/apps/list';
import { useI18n } from '../../i18n';

/** How this page reaches the app around it. It rejects when the app refuses a call. */
export interface AppsBridge {
  call<Name extends AppsCall>(
    name: Name,
    given: AppsCalls[Name]['given']
  ): Promise<AppsCalls[Name]['answer']>;
  /** Runs when the bar, the sign-in or the app in front changed. */
  onChange(run: () => void): void;
}

let bridge: AppsBridge | null = null;
const reach = () => {
  if (!bridge) throw new Error('The apps are not connected');
  return bridge;
};

export const appsQuery = queryOptions({
  queryKey: ['apps'],
  queryFn: () => reach().call('state', {}),
  staleTime: Number.POSITIVE_INFINITY,
  networkMode: 'always',
});

/** Once, before the first page is drawn. */
export function connectApps(to: AppsBridge, client: QueryClient) {
  bridge = to;
  to.onChange(
    () => void client.invalidateQueries({ queryKey: appsQuery.queryKey })
  );
}

export const useApps = () => useQuery(appsQuery).data;
/** The answer on the page is an old one. The window shows the page after that. */
export const useAppsWait = () => useQuery(appsQuery).isFetching;

/** What a person can do with an app. The bar changes at once, and goes back if the app says no. */
export function useAppActions() {
  const client = useQueryClient();
  const { t } = useI18n();
  const failed = () => void toast.error(t('apps.failed'));
  const go = useMutation({
    networkMode: 'always',
    mutationFn: ({
      name,
      app,
    }: {
      name: 'open' | 'openHere' | 'signIn';
      app?: OpenId | null;
    }) =>
      name === 'signIn'
        ? reach().call(name, { app: app ?? null })
        : name === 'openHere'
          ? reach().call(name, { app: app as AppId })
          : reach().call(name, { app: app as OpenId }),
    onError: failed,
  });
  const arrange = useMutation({
    networkMode: 'always',
    // One after the other, so that quick presses arrive in their order.
    scope: { id: 'apps' },
    mutationFn: ({ ask }: { ask: () => Promise<null>; pins: AppId[] }) => ask(),
    onMutate: async ({ pins }) => {
      await client.cancelQueries({ queryKey: appsQuery.queryKey });
      client.setQueryData<AppsState>(
        appsQuery.queryKey,
        (state) => state && { ...state, pins }
      );
    },
    onError: failed,
    onSettled: () => client.invalidateQueries({ queryKey: appsQuery.queryKey }),
  });
  const pinned = () => [
    ...(client.getQueryData<AppsState>(appsQuery.queryKey)?.pins ?? []),
  ];
  return {
    open: (app: OpenId) => go.mutate({ name: 'open', app }),
    openHere: (app: AppId) => go.mutate({ name: 'openHere', app }),
    signIn: (app: OpenId | null) => go.mutate({ name: 'signIn', app }),
    pin(app: AppId, on: boolean) {
      const rest = pinned().filter((other) => other !== app);
      arrange.mutate({
        ask: () => reach().call('pin', { app, on }),
        pins: on ? [...rest, app] : rest,
      });
    },
    move(app: AppId, place: number) {
      const rest = pinned().filter((other) => other !== app);
      rest.splice(place, 0, app);
      arrange.mutate({
        ask: () => reach().call('move', { app, place }),
        pins: rest,
      });
    },
  };
}
