import 'server-only';

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';

/**
 * What the run lists show. A run also stores the answer and the error of the
 * called address; those stay on the server.
 */
export const CRON_RUN_LIST_COLUMNS =
  'id, job_id, status, start_time, end_time, http_status, duration_ms, created_at';

/**
 * The server client for a workspace's scheduled jobs and runs, for a person who
 * holds the permission of the Cron pages; `null` for everyone else. The tables
 * are read on the server only, so every query needs the returned `wsId`.
 */
export async function getWorkspaceCronReader(wsId: string) {
  const permissions = await getPermissions({ wsId });
  if (!permissions || permissions.withoutPermission('ai_lab')) return null;
  return { sbAdmin: await createAdminClient(), wsId: permissions.wsId };
}
