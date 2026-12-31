import { readGroupPolicy } from '../groups/policy';
import {
  type AnyRecord,
  getConfirmedOwnerAddress,
  privateTable,
} from './shared';

/**
 * Whether a member may open this mailbox now. The row needs `domain_id`,
 * `metadata` and `status`. Membership and roles are for the caller to check.
 */
export async function isMailboxOpenTo(
  admin: AnyRecord,
  userId: string,
  mailbox: AnyRecord | null
): Promise<boolean> {
  if (mailbox?.status !== 'active') return false;
  if (!readGroupPolicy(mailbox.metadata)) return true;
  // SR-926: the personal-mailbox gate keys on the confirmed Auth email.
  const ownerAddress = await getConfirmedOwnerAddress(admin, userId);
  if (!ownerAddress) return false;
  const { data: personal, error } = await privateTable(admin, 'mail_mailboxes')
    .select('status')
    .eq('created_by', userId)
    .eq('address', ownerAddress)
    .eq('type', 'personal')
    .eq('domain_id', mailbox.domain_id)
    .maybeSingle();
  if (error) throw error;
  return personal?.status === 'active';
}
