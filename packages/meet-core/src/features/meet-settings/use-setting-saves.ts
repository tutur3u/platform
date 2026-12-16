'use client';

import {
  type QueryClient,
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { MeetSettingKey, SettingReason } from './setting-access';
import type { SettingsPatch, SettingValues } from './setting-values';

/** One toast each, so a run of changes never stacks up messages. */
export const SETTINGS_SAVED_TOAST = 'meet-settings-saved';
export const SETTINGS_FAILED_TOAST = 'meet-settings-failed';

type Change = {
  patch: SettingsPatch;
  /** What Undo restores; absent for a change that cannot be undone. */
  previous?: SettingsPatch;
};

const changedKeys = (patch: SettingsPatch) =>
  Object.keys(patch) as (keyof SettingsPatch & MeetSettingKey)[];
const same = (left: unknown, right: unknown) =>
  JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
const saveKey = (id: string) => ['meet-setting-save', id];

/**
 * What is left of a queued change once newer queued changes are counted. A
 * value that a newer change replaces is never sent.
 */
function outstanding(client: QueryClient, id: string, change: Change) {
  const queued = client
    .getMutationCache()
    .findAll({ mutationKey: saveKey(id), exact: true, status: 'pending' })
    .map((mutation) => mutation.state.variables as Change);
  const newer = queued.slice(queued.indexOf(change) + 1);
  return Object.fromEntries(
    Object.entries(change.patch).filter(
      ([key]) => !newer.some(({ patch }) => key in patch)
    )
  ) as SettingsPatch;
}

function failureMessage(error: unknown) {
  const { code, status } = (error ?? {}) as { code?: string; status?: number };
  if (code === 'MEET_HOST_PLAN_REQUIRED') return 'reasons.plan' as const;
  if (status === 403) return 'refused' as const;
  return 'save_failed' as const;
}

/**
 * Saves setting changes one at a time, in the order they were made. A change
 * shows at once and stays until the source reports it; a failed one drops
 * out, which puts the saved value back, and a message says so.
 */
export function useSettingSaves({
  id,
  values,
  reason,
  write,
  canUndo,
}: {
  /** The meeting or workspace; changes to one never wait for another's. */
  id: string;
  /** The saved values, without pending changes. */
  values: SettingValues | null;
  reason: (key: MeetSettingKey) => SettingReason | null;
  /** Stores the change; resolves once `values` can be read back with it. */
  write: (patch: SettingsPatch) => Promise<unknown>;
  /** Whether the source can store this earlier value again. */
  canUndo: (patch: SettingsPatch) => boolean;
}) {
  const t = useTranslations('meet.settings');
  const client = useQueryClient();
  const pending = useMutationState({
    filters: { mutationKey: saveKey(id), exact: true, status: 'pending' },
    select: (mutation) => mutation.state.variables as Change,
  });
  const shown = useMemo(
    () =>
      values &&
      pending.reduce<SettingValues>(
        (merged, { patch }) => ({ ...merged, ...patch }),
        values
      ),
    [pending, values]
  );
  // Undo runs from a toast, after later renders.
  const latest = useRef({ shown, reason, write });
  useLayoutEffect(() => {
    latest.current = { shown, reason, write };
  });
  // Once settings close, nothing here sees later changes, so an Undo could
  // overwrite them. Saves still finish, but offer none.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      toast.dismiss(SETTINGS_SAVED_TOAST);
    };
  }, []);

  const { mutate } = useMutation({
    mutationKey: saveKey(id),
    scope: { id: `meet-settings:${id}` },
    networkMode: 'always',
    retry: false,
    mutationFn: async (change: Change) => {
      const patch = outstanding(client, id, change);
      if (!Object.keys(patch).length) return { saved: false };
      await latest.current.write(patch);
      return { saved: true };
    },
    onSuccess: ({ saved }, change) => {
      if (!saved) return;
      toast.dismiss(SETTINGS_FAILED_TOAST);
      const { previous } = change;
      toast.success(t('saved'), {
        id: SETTINGS_SAVED_TOAST,
        action:
          open.current && previous && canUndo(previous)
            ? { label: t('undo'), onClick: () => undo(change) }
            : undefined,
      });
    },
    onError: (error) => {
      toast.dismiss(SETTINGS_SAVED_TOAST);
      toast.error(t(failureMessage(error)), { id: SETTINGS_FAILED_TOAST });
    },
  });

  /** Restores only what still holds this change's value. */
  const undo = ({ patch, previous }: Change) => {
    const now = latest.current;
    const restored = Object.fromEntries(
      Object.entries(previous ?? {}).filter(
        ([key]) =>
          now.reason(key as MeetSettingKey) === null &&
          same(
            now.shown?.[key as keyof SettingValues],
            patch[key as keyof SettingsPatch]
          )
      )
    ) as SettingsPatch;
    if (Object.keys(restored).length) mutate({ patch: restored });
  };

  const save = (patch: SettingsPatch) => {
    const now = latest.current;
    const keys = changedKeys(patch);
    if (!now.shown || keys.some((key) => now.reason(key) !== null)) return;
    if (keys.every((key) => same(now.shown?.[key], patch[key]))) return;
    mutate({
      patch,
      previous: Object.fromEntries(
        keys.map((key) => [key, now.shown?.[key]])
      ) as SettingsPatch,
    });
  };

  return { values: shown, save };
}
