import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { resolveWorkspaceId } from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';

export const EMAIL_APPEALS_FLAG = 'email_blacklist_appeals';

type FlagSchema = {
  public: {
    Tables: Record<never, never>;
    Views: Record<never, never>;
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
    Functions: {
      email_appeal_is_enabled: {
        Args: { p_ws_id: string };
        Returns: boolean;
      };
    };
  };
};

/**
 * Asks the database, as every SQL check does: the workspace's recorded
 * `email_blacklist_appeals` flag row decides. Any error, including a database
 * without the appeal migrations, reads as off.
 */
export async function isEmailAppealsEnabled(wsId: string): Promise<boolean> {
  if (!wsId?.trim()) return false;
  const admin = await createAdminClient<FlagSchema>({ noCookie: true });
  const { data, error } = await admin.rpc('email_appeal_is_enabled', {
    p_ws_id: resolveWorkspaceId(wsId),
  });
  if (error) {
    console.error('Failed to read the email appeals flag', {
      code: error.code,
    });
    return false;
  }
  return data === true;
}

export async function readEmailAppealAccess(wsId: string): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  return (
    !error &&
    isVerifiedTuturuuuStaffSession(user) &&
    (await isEmailAppealsEnabled(wsId))
  );
}
