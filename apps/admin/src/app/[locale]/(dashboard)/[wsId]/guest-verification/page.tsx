import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { GUEST_VERIFICATION_PRODUCTS } from '@tuturuuu/utils/guest-verification-override';
import { isQaTestAccount } from '@tuturuuu/utils/qa-test-account';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { readGuestVerificationStatus } from '@/lib/guest-verification/store';
import { enforceInfrastructureRootWorkspace } from '../enforce-infrastructure-root';
import { GuestVerificationClient } from './guest-verification-client';

interface Props {
  params: Promise<{
    wsId: string;
  }>;
}

export default async function GuestVerificationPage({ params }: Props) {
  await connection();
  const { wsId } = await params;
  await enforceInfrastructureRootWorkspace(wsId);

  const sessionUser = await getSatelliteAppSessionUser('infra');
  if (!sessionUser?.id) notFound();

  const sbAdmin = (await createAdminClient({
    noCookie: true,
  })) as TypedSupabaseClient;
  const { data, error } = await sbAdmin.auth.admin
    .getUserById(sessionUser.id)
    .catch(() => ({ data: { user: null }, error: new Error('unavailable') }));
  const currentUser = data.user;
  if (
    error ||
    !currentUser ||
    currentUser.id !== sessionUser.id ||
    !currentUser.email ||
    !currentUser.email_confirmed_at ||
    !isExactTuturuuuDotComEmail(currentUser.email) ||
    !isVerifiedTuturuuuStaffSession(currentUser) ||
    isQaTestAccount(currentUser) ||
    (currentUser.banned_until &&
      Date.parse(currentUser.banned_until) > Date.now())
  ) {
    notFound();
  }

  const { data: membership } = await sbAdmin
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', ROOT_WORKSPACE_ID)
    .eq('user_id', currentUser.id)
    .eq('type', 'MEMBER')
    .maybeSingle();
  if (!membership) notFound();

  const initialStatus = await readGuestVerificationStatus(sbAdmin, {
    includeExpired: true,
    auditLimit: 50,
  }).catch(() => ({
    evaluatedAt: new Date().toISOString(),
    overrides: [],
    audit: [],
  }));

  return (
    <GuestVerificationClient
      products={[...GUEST_VERIFICATION_PRODUCTS]}
      initialStatus={initialStatus}
    />
  );
}
