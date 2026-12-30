import type { MobileProviderLoginState } from '@tuturuuu/internal-api/infrastructure/mobile';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { normalizeBooleanValue } from './mobile-version-policy';

/** Web reads the same setting in `apps/web/src/lib/mobile-version-policy.ts`. */
export const MOBILE_PROVIDER_LOGIN_ENABLED_CONFIG_KEY =
  'MOBILE_PROVIDER_LOGIN_ENABLED';

export async function readMobileProviderLogin(
  sbAdmin: TypedSupabaseClient
): Promise<MobileProviderLoginState> {
  const { data, error } = await sbAdmin
    .from('workspace_configs')
    .select('value')
    .eq('ws_id', ROOT_WORKSPACE_ID)
    .eq('id', MOBILE_PROVIDER_LOGIN_ENABLED_CONFIG_KEY)
    .maybeSingle();
  if (error) throw error;

  return {
    checkedAt: new Date().toISOString(),
    enabled: normalizeBooleanValue(data?.value),
  };
}

export async function writeMobileProviderLogin(
  sbAdmin: TypedSupabaseClient,
  enabled: boolean
) {
  const { error } = await sbAdmin.from('workspace_configs').upsert(
    {
      id: MOBILE_PROVIDER_LOGIN_ENABLED_CONFIG_KEY,
      updated_at: new Date().toISOString(),
      value: String(enabled),
      ws_id: ROOT_WORKSPACE_ID,
    },
    { onConflict: 'ws_id,id' }
  );
  if (error) throw error;
}
