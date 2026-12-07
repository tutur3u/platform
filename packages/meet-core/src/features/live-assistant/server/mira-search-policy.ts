import 'server-only';
import { workspaceAllowsGoogleSearch } from '@tuturuuu/ai/tools/workspace-search-policy';
import { createAdminClient } from '@tuturuuu/supabase/next/server';

/**
 * Whether Mira may ground on Google Search for these workspaces: each one
 * (the meeting workspace and the paying workspace) must allow Search. An
 * unreadable setting, including a schema without workspace configs,
 * withholds it.
 */
export async function miraSearchAllowedForWorkspaces(
  workspaceIds: Array<string | null | undefined>
) {
  const ids = [...new Set(workspaceIds.filter((id): id is string => !!id))];
  if (!ids.length) return false;
  try {
    const admin = await createAdminClient({ noCookie: true });
    const allowed = await Promise.all(
      ids.map((id) => workspaceAllowsGoogleSearch(admin, id))
    );
    return allowed.every(Boolean);
  } catch {
    return false;
  }
}

/**
 * The Google Search decision for a new private Live voice session, signed
 * into its claims: personal mode, Search not switched off for this Worker,
 * not paid with a workspace key, and allowed by the meeting and paying
 * workspaces.
 */
export async function privateLiveWebSearch(input: {
  mode: 'personal' | 'room';
  workspaceKey: boolean;
  searchEnabled: boolean;
  scenario?: boolean;
  meetingWorkspaceId: string;
  billingWorkspaceId: string;
}) {
  return (
    !input.scenario &&
    input.mode === 'personal' &&
    !input.workspaceKey &&
    input.searchEnabled &&
    (await miraSearchAllowedForWorkspaces([
      input.meetingWorkspaceId,
      input.billingWorkspaceId,
    ]))
  );
}
