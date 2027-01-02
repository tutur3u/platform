import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';

const Invitation = z
  .strictObject({
    id: z.uuid(),
    endsAt: z.iso.datetime({ offset: true }),
    accepted: z.boolean(),
  })
  .nullable();
export type CanaryInvitation = NonNullable<z.infer<typeof Invitation>>;

type Answer = PromiseLike<{ data: unknown; error: unknown }>;
type InvitationFunctions = {
  rpc(name: 'canary_my_invitation', args: { p_user_id: string }): Answer;
  rpc(
    name: 'canary_accept' | 'canary_leave',
    args: { p_user_id: string; p_id: string }
  ): Answer;
};

/** Off unless the server setting says exactly true. */
export const isCanaryAccessOn = () =>
  process.env.DESKTOP_CANARY_ACCESS_ENABLED === 'true';

async function functions() {
  const admin = await createAdminClient({ noCookie: true });
  return admin.schema('private') as unknown as InvitationFunctions;
}

/**
 * The open invitation for the confirmed address of this account. The database
 * reads the address itself. Pass only an account that Auth verified just now.
 */
export async function readCanaryInvitation(userId: string) {
  const { data, error } = await (
    await functions()
  ).rpc('canary_my_invitation', { p_user_id: userId });
  if (error) throw new Error('Canary invitation unavailable');
  return Invitation.parse(data);
}

/** False when this invitation isn't open for this account. */
export async function acceptCanaryInvitation(userId: string, id: string) {
  const { data, error } = await (
    await functions()
  ).rpc('canary_accept', {
    p_user_id: userId,
    p_id: id,
  });
  if (error) throw new Error('Canary invitation unavailable');
  return z.boolean().parse(data);
}

/** Declines or gives back. The invitation is deleted with its address. */
export async function leaveCanaryInvitation(userId: string, id: string) {
  const { error } = await (
    await functions()
  ).rpc('canary_leave', {
    p_user_id: userId,
    p_id: id,
  });
  if (error) throw new Error('Canary invitation unavailable');
}
