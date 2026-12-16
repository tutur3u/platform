'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getWorkspaceMeetSettings,
  updateWorkspaceMeetSettings,
  type WorkspaceMeetSettingsPayload,
} from '@tuturuuu/internal-api';
import { LIVE_ACTIVITIES_FEATURE } from '../call/lib/live-activities-state';
import type { WorkspaceMeetSettings } from '../workspace-settings/settings';
import { type MeetSettingKey, workspaceSettingReason } from './setting-access';
import type { SettingSource } from './setting-source';
import {
  type SettingsPatch,
  workspaceSettingValues,
  workspaceUpdate,
} from './setting-values';
import type { MeetSettingsSurface } from './surface';
import { useSettingSaves } from './use-setting-saves';

export const workspaceMeetSettingsKey = (wsId: string) => [
  'meet-workspace-settings',
  wsId,
];

const read = async (wsId: string) =>
  (await getWorkspaceMeetSettings(wsId)) as WorkspaceMeetSettings;
const refused = (error: unknown) =>
  (error as { status?: number } | null)?.status === 403;

/**
 * What new meetings in the workspace start with. Only people who manage the
 * workspace's settings may read them; for everyone else the controls say so.
 */
export function useWorkspaceSource(
  { workspace, account }: MeetSettingsSurface,
  enabled: boolean
): SettingSource {
  const client = useQueryClient();
  const wsId = workspace?.id ?? '';
  const asks =
    !!wsId && !!account && !!workspace?.member && workspace.canManage !== false;
  const queryKey = workspaceMeetSettingsKey(wsId);
  const query = useQuery({
    queryKey,
    queryFn: () => read(wsId),
    enabled: enabled && asks,
    staleTime: 0,
    retry: (failures, error) => failures < 1 && !refused(error),
  });
  const manager = asks && !refused(query.error);
  const saved = manager ? query.data : undefined;
  const reason = (key: MeetSettingKey) =>
    workspaceSettingReason(key, { manager });

  const write = async (patch: SettingsPatch) => {
    // The API replaces the whole set, so each change builds on what the
    // workspace holds at that moment, not on what this page last loaded.
    const next = await updateWorkspaceMeetSettings(
      wsId,
      workspaceUpdate(await read(wsId), patch) as Pick<
        WorkspaceMeetSettingsPayload,
        'roomDefaults' | 'roomMiraEnabled'
      >
    );
    await client.cancelQueries({ queryKey });
    client.setQueryData(queryKey, next);
  };

  const saves = useSettingSaves({
    id: `workspace:${wsId}`,
    values: saved ? workspaceSettingValues(saved) : null,
    reason,
    write,
    canUndo: () => true,
  });
  return {
    scope: 'workspace',
    status: saved || !manager ? 'ready' : query.isError ? 'error' : 'loading',
    values: saves.values,
    reason,
    supports: (feature) => feature !== LIVE_ACTIVITIES_FEATURE,
    save: saves.save,
    retry: () => void query.refetch(),
  };
}
