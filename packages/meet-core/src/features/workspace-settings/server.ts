import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Database } from '@tuturuuu/types';
import {
  parseWorkspaceMeetSettings,
  type WorkspaceMeetSettings,
  type WorkspaceMeetSettingsUpdate,
} from './settings';

type AdminClient = Awaited<ReturnType<typeof createAdminClient<Database>>>;

const COLUMNS = 'room_defaults, room_mira_enabled, revision, updated_at';

/**
 * The workspace's Meet defaults, or the platform defaults when it has none.
 * Callers decide what a failed read means; this throws on a lookup error.
 */
export async function readWorkspaceMeetSettings(
  wsId: string,
  db?: AdminClient
): Promise<WorkspaceMeetSettings> {
  const client = db ?? (await createAdminClient({ noCookie: true }));
  const { data, error } = await client
    .schema('private')
    .from('workspace_meet_settings')
    .select(COLUMNS)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) throw new Error('workspace_meet_settings_read_failed');
  return parseWorkspaceMeetSettings(data);
}

/**
 * Stores the workspace's Meet defaults. The caller has already checked that
 * the actor manages workspace settings; the database advances the revision.
 */
export async function writeWorkspaceMeetSettings(
  wsId: string,
  update: WorkspaceMeetSettingsUpdate,
  actorId: string,
  db?: AdminClient
): Promise<WorkspaceMeetSettings> {
  const client = db ?? (await createAdminClient({ noCookie: true }));
  const { data, error } = await client
    .schema('private')
    .from('workspace_meet_settings')
    .upsert(
      {
        ws_id: wsId,
        room_defaults: update.roomDefaults,
        room_mira_enabled: update.roomMiraEnabled,
        updated_by: actorId,
      },
      { onConflict: 'ws_id' }
    )
    .select(COLUMNS)
    .single();
  if (error) throw new Error('workspace_meet_settings_write_failed');
  return parseWorkspaceMeetSettings(data);
}
