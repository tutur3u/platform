import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { accountPrivateRpc } from '@tuturuuu/utils/account-benefits-server';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { isActiveQaStaffHost } from '@tuturuuu/utils/qa-test-account';
import { MeetCallAccessError } from '../lib/call-access';
import {
  PROGRAMMING_HOST_ACCESS_REQUIRED,
  PROGRAMMING_LEARNER_ACCESS_REQUIRED,
} from '../lib/programming-access-codes';
import type { SignedInMeetCallAccess } from './room-service';

function playgroundsAllowed(actorId: string) {
  return accountPrivateRpc<boolean>('account_playgrounds_allowed', {
    p_actor_id: actorId,
  });
}

/**
 * The Meet hosting staff rule, read from the live Auth user: a verified
 * Tuturuuu staff session, or an active `ttr qa users --staff` host until its
 * run expires. Banned accounts never qualify.
 */
async function isProgrammingStaffHost(ownerId: string) {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db.auth.admin.getUserById(ownerId);
  if (error) throw new Error('Programming host lookup failed');
  const user = data.user;
  if (!user) return false;
  if (user.banned_until && Date.parse(user.banned_until) > Date.now())
    return false;
  return isVerifiedTuturuuuStaffSession(user) || isActiveQaStaffHost(user);
}

/** The host may open a playground for the room on their own access. */
export async function requireHostPlaygroundAccess(
  access: SignedInMeetCallAccess,
  elevated: boolean
) {
  if (elevated || (await playgroundsAllowed(access.user.id))) return;
  throw new MeetCallAccessError(
    403,
    'Playground access required',
    PROGRAMMING_HOST_ACCESS_REQUIRED
  );
}

/**
 * Admits the caller to the room's playground. Every run, save and preview is
 * charged to the host, so:
 * - an elevated meeting admits everyone in the room;
 * - otherwise the host must hold playground access, and a learner joins on it
 *   when the host is staff;
 * - any other room keeps the learner's own entitlement.
 */
export async function requirePlaygroundAdmission(
  access: SignedInMeetCallAccess,
  elevated: boolean
) {
  if (elevated) return;
  const ownerId = access.meeting.creator_id!;
  const learnerId = access.user.id;
  const [ownerAllowed, learnerAllowed] = await Promise.all([
    playgroundsAllowed(ownerId),
    learnerId === ownerId ? true : playgroundsAllowed(learnerId),
  ]);
  if (!ownerAllowed)
    throw new MeetCallAccessError(
      403,
      'Host playground access required',
      PROGRAMMING_HOST_ACCESS_REQUIRED
    );
  if (learnerAllowed || (await isProgrammingStaffHost(ownerId))) return;
  throw new MeetCallAccessError(
    403,
    'Playground access required',
    PROGRAMMING_LEARNER_ACCESS_REQUIRED
  );
}
