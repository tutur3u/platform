import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { cache } from 'react';

export const canOpenManagement = cache(async (userId: string) => {
  const admin = await createAdminClient({ noCookie: true });
  return isVerifiedTuturuuuStaffSession(
    await getVerifiedAuthUser(admin, userId),
    { allowXwf: true }
  );
});
