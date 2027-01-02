import {
  type QueryClient,
  queryOptions,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import type { AppLockSetting } from '../../../../../src/shared/lock';
import type { AppFacts, SettingsWay } from '../../../../../src/shared/settings';
import type { KeptName } from '../../../../../src/shared/settings-kept';
import type { Channel, UpdateWhen } from '../../../../../src/shared/updates';
import { call, onChange, type OwnAnswer } from '../../this-mac';

const MAC = 'settings-mac';
const LOCK = [MAC, 'lock'];

/**
 * A locked app refuses every question. That is a fault and not null, so what
 * was known before stays.
 */
async function read<Value>(name: string): Promise<Value | null> {
  const answer = await call(name);
  if (!answer.ok) throw new Error(answer.why);
  return answer.value as Value | null;
}
const once = { staleTime: Number.POSITIVE_INFINITY, retry: false };

export const factsQuery = queryOptions({
  queryKey: [MAC, 'facts'],
  queryFn: () => read<AppFacts>('settings.facts'),
  ...once,
});
/** Null: this Mac has no lock for the app. */
export const lockQuery = queryOptions({
  queryKey: LOCK,
  queryFn: () => read<AppLockSetting>('appLock'),
  ...once,
});
export const useAppFacts = () => useQuery(factsQuery);
export const useAppLock = () => useQuery(lockQuery);

export const askAgain = (client: QueryClient) =>
  client.invalidateQueries({ queryKey: [MAC] });

/** Asks again when something changed on this Mac. Once, in the frame. */
export function useMacNews() {
  const client = useQueryClient();
  useEffect(() => onChange(() => void askAgain(client)), [client]);
}

/** What somebody closed or folded here. A new choice shows at once. */
export function useKept() {
  const client = useQueryClient();
  const facts = useAppFacts().data;
  return {
    isKnown: facts != null,
    kept: facts?.kept ?? {},
    keep(name: KeptName, on: boolean) {
      client.setQueryData(
        factsQuery.queryKey,
        (now) => now && { ...now, kept: { ...now.kept, [name]: on } }
      );
      // It is not shown as closed if this Mac did not take it.
      void call('settings.keep', { name, on }).then(({ ok }) => {
        if (!ok) void client.invalidateQueries(factsQuery);
      });
    },
  };
}

/** What the lock does is known only from the lock, so it is read after each answer. */
export function useReadLock() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: LOCK });
}
export const changeAppLock = (change: { on: boolean } | { after: number }) =>
  call('changeAppLock', change);
export const lockNow = () => call('lockNow');

export const closeSettings = () => void call('settings.close');
/** Only just after a click. Settings closes, and the place opens behind it. */
export async function leaveFor(way: SettingsWay): Promise<OwnAnswer> {
  if (way.to === 'lumen' || (way.to === 'app' && way.app === 'lumen'))
    return { ok: false, why: 'not-allowed' };
  return call('settings.go', way);
}
/** Folds the sidebar to its icons, or opens it. The facts say what it is then. */
export const foldSidebar = (isFolded: boolean) =>
  call('settings.fold', { isFolded });
/** Offline mode. The facts say whether it is on, once whatever is open agreed. */
export const turnOffline = (on: boolean) => call('settings.offline', { on });
export const checkForUpdate = () => call('settings.check');
export const retryUpdate = () => call('settings.retry');
export const acceptUpdate = (version: string) =>
  call('settings.accept', { version });
export const updateBySelf = (on: boolean) =>
  call('settings.updateAuto', { on });
export const updateWhen = (when: UpdateWhen) =>
  call('settings.updateWhen', { when });
export const installUpdate = () => call('settings.install');
/** The app asks before it opens the other one. */
export const openChannel = (to: Channel) => call('settings.channel', { to });
export const exportCopy = () => call('settings.export');
