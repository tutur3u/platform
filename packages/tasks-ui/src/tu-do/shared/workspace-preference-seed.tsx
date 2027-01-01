'use client';

import { useQueryClient } from '@tanstack/react-query';
import { TASK_QUICK_CREATE_TARGET_LIST_CONFIG_ID } from '@tuturuuu/internal-api/users';
import { TASK_UNPRIORITIZED_POSITION_CONFIG_ID } from '@tuturuuu/utils/task-helper';
import { useLayoutEffect, useState } from 'react';
import { TASK_CARD_HOTKEYS_CONFIG_ID } from './task-card-hotkeys';
import {
  TASK_DIALOG_CREATE_PRESENTATION_CONFIG_ID,
  TASK_DIALOG_DEFAULT_PRESENTATION_CONFIG_ID,
  TASK_DIALOG_EDIT_PRESENTATION_CONFIG_ID,
  TASK_DOCUMENT_CREATE_PRESENTATION_CONFIG_ID,
  TASK_DOCUMENT_EDIT_PRESENTATION_CONFIG_ID,
  TASK_OPEN_MODE_CONFIG_ID,
} from './task-dialog-presentation';
import {
  DEFAULT_SHOW_TASK_IDENTIFIER,
  TASKS_SHOW_TASK_IDENTIFIER_CONFIG_ID,
} from './task-display-preferences';
import { TASKS_SHOW_REVIEW_DUE_DATES_CONFIG_ID } from './task-due-date-visibility';
import { DEFAULT_TASK_QUICK_CREATE_TARGET_LIST } from './task-quick-create-target-list';
import {
  DEFAULT_TASK_SOUND_EFFECTS_VOLUME,
  TASK_SOUND_EFFECTS_ENABLED_CONFIG_ID,
  TASK_SOUND_EFFECTS_VOLUME_CONFIG_ID,
} from './task-sound-effects';
import { canApplyServerCopy } from './use-board-server-seed';

/**
 * Preferences a workspace page reads on load, with the value its readers cache
 * when the user stored none. The dialog presentations stay `null`, because
 * their fallback depends on another preference.
 *
 * Preferences with their own access rule, such as `SHOW_VERSION_BADGE`, do not
 * belong here: they load through their API route.
 */
export const WORKSPACE_USER_CONFIG_DEFAULTS: Readonly<
  Record<string, string | null>
> = {
  EXPERIMENTAL_SORBET_UI: '',
  SORBET_THEME: '',
  SIDEBAR_NAV_LABELS: '',
  SIDEBAR_BEHAVIOR: 'expanded',
  TASK_DRAFT_MODE_ENABLED: '',
  [TASK_CARD_HOTKEYS_CONFIG_ID]: '',
  [TASK_OPEN_MODE_CONFIG_ID]: '',
  [TASK_DIALOG_DEFAULT_PRESENTATION_CONFIG_ID]: null,
  [TASK_DIALOG_CREATE_PRESENTATION_CONFIG_ID]: null,
  [TASK_DIALOG_EDIT_PRESENTATION_CONFIG_ID]: null,
  [TASK_DOCUMENT_CREATE_PRESENTATION_CONFIG_ID]: null,
  [TASK_DOCUMENT_EDIT_PRESENTATION_CONFIG_ID]: null,
  [TASK_QUICK_CREATE_TARGET_LIST_CONFIG_ID]:
    DEFAULT_TASK_QUICK_CREATE_TARGET_LIST,
  [TASK_SOUND_EFFECTS_ENABLED_CONFIG_ID]: 'true',
  [TASK_SOUND_EFFECTS_VOLUME_CONFIG_ID]: String(
    DEFAULT_TASK_SOUND_EFFECTS_VOLUME
  ),
  [TASK_UNPRIORITIZED_POSITION_CONFIG_ID]: 'first',
  [TASKS_SHOW_REVIEW_DUE_DATES_CONFIG_ID]: 'false',
  [TASKS_SHOW_TASK_IDENTIFIER_CONFIG_ID]: String(DEFAULT_SHOW_TASK_IDENTIFIER),
};

function seedEntries(values: Record<string, string | null> | undefined) {
  if (!values) return [];
  return Object.entries(WORKSPACE_USER_CONFIG_DEFAULTS)
    .filter(([id]) => Object.hasOwn(values, id))
    .map(([id, fallback]) => ({
      key: ['user-config', id] as const,
      data: values[id] ?? fallback,
    }));
}

/**
 * Puts the preferences read during the server render into the query cache, so
 * a page does not request each one. A preference the server did not read has no
 * entry and loads in the browser. A value written in this tab since
 * `snapshotAt`, or one still being saved, is never replaced.
 */
export function useWorkspacePreferenceSeed(
  values: Record<string, string | null> | undefined,
  snapshotAt: number
) {
  const queryClient = useQueryClient();
  // Rendering only creates queries absent from the cache.
  useState(() => {
    for (const { key, data } of seedEntries(values)) {
      if (queryClient.getQueryState(key) !== undefined) continue;
      queryClient.setQueryData(key, data, { updatedAt: snapshotAt });
    }
    return null;
  });

  useLayoutEffect(() => {
    if (queryClient.isMutating() > 0) return;
    for (const { key, data } of seedEntries(values)) {
      if (canApplyServerCopy(queryClient, key, snapshotAt))
        queryClient.setQueryData(key, data, { updatedAt: snapshotAt });
    }
  }, [queryClient, snapshotAt, values]);
}
