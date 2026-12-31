import type { MailMailbox, MailMailboxRole, MailRouteContext } from '../types';
import { isMailboxOpenTo } from './mailbox-access';
import {
  type AnyRecord,
  getAdminClient,
  getCanonicalUserDisplayNames,
  privateTable,
  toMailbox,
} from './shared';

export type ExistingMailbox = Pick<
  MailMailbox,
  'address' | 'displayName' | 'id' | 'role' | 'type'
>;

/**
 * The mailboxes that the caller can open now, for clients that must not change
 * anything by looking. Bootstrap creates or updates the personal mailbox, so
 * this reads the memberships directly.
 */
export async function listExistingMailboxes(
  ctx: MailRouteContext
): Promise<{ mailboxes: ExistingMailbox[]; user: { id: string } }> {
  const admin = await getAdminClient(ctx.readBudget);
  const { data, error } = await privateTable(admin, 'mail_mailbox_members')
    .select(
      'role, mailbox:mail_mailboxes!mail_mailbox_members_mailbox_id_fkey!inner(id, address, created_by, display_name, domain_id, metadata, status, type)'
    )
    .eq('user_id', ctx.user.id)
    .eq('mailbox.status', 'active');
  if (error) throw new Error(`Failed to load mailboxes: ${error.message}`);

  const members = (data ?? []) as {
    mailbox: AnyRecord;
    role: MailMailboxRole;
  }[];
  const isOpen = await Promise.all(
    members.map(({ mailbox }) => isMailboxOpenTo(admin, ctx.user.id, mailbox))
  );
  const rows = members.filter((_member, index) => isOpen[index]);
  const names = await getCanonicalUserDisplayNames(
    admin,
    rows.flatMap(({ mailbox }) =>
      mailbox.type === 'personal' ? [mailbox.created_by] : []
    )
  );
  const mailboxes = rows.map(({ mailbox, role }) => {
    const { address, displayName, id, type } = toMailbox(
      mailbox,
      role,
      names.get(mailbox.created_by)
    );
    return { address, displayName, id, role, type };
  });
  return {
    mailboxes: mailboxes.sort(
      (one, other) =>
        one.type.localeCompare(other.type) ||
        one.address.localeCompare(other.address)
    ),
    user: { id: ctx.user.id },
  };
}
