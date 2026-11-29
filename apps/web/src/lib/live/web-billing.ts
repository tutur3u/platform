import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { PERSONAL_WORKSPACE_SLUG } from '@tuturuuu/utils/constants';
import { LiveBillingError } from './billing';

/**
 * Workspace credits selected from the Personal dashboard use that workspace
 * as the access context too. Callers must verify membership in the result.
 */
export function selectWebLiveAccessWorkspace({
  wsId,
  creditSource,
  creditWsId,
}: {
  wsId: string;
  creditSource: 'personal' | 'workspace';
  creditWsId?: string;
}) {
  return creditSource === 'workspace' &&
    wsId.toLowerCase() === PERSONAL_WORKSPACE_SLUG
    ? (creditWsId ?? wsId)
    : wsId;
}

/**
 * Web Live bills the actor's personal workspace or the access workspace,
 * as selected by the dashboard credit source. Caller input can only narrow
 * that choice, never name another workspace.
 */
export async function resolveBillingWorkspace({
  accessWsId,
  creditSource,
  creditWsId,
  userId,
}: {
  accessWsId: string;
  creditSource: 'personal' | 'workspace';
  creditWsId?: string;
  userId: string;
}) {
  if (creditSource === 'personal') {
    const sbAdmin = await createAdminClient({ noCookie: true });
    const { data, error } = await sbAdmin
      .from('workspaces')
      .select('id, workspace_members!inner(user_id)')
      .eq('creator_id', userId)
      .eq('personal', true)
      .eq('workspace_members.user_id', userId)
      .eq('workspace_members.type', 'MEMBER')
      .maybeSingle();
    if (error) throw new Error('Failed to resolve personal workspace');
    if (!data?.id || (creditWsId && creditWsId !== data.id)) {
      throw new LiveBillingError(
        'Invalid personal credit source.',
        'INVALID_CREDIT_SOURCE',
        403
      );
    }
    return data.id;
  }

  if (creditWsId && creditWsId !== accessWsId) {
    throw new LiveBillingError(
      'Invalid workspace credit source.',
      'INVALID_CREDIT_SOURCE',
      403
    );
  }
  return accessWsId;
}
