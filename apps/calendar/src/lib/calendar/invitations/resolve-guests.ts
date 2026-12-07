import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { z } from 'zod';
import { InvitationError } from './context';
import type { QueueSummary } from './delivery';
import {
  contactEmailsVisible,
  type GuestEmailPolicy,
} from './guest-visibility';
import type { GuestInput } from './guests';

export type ResolvedGuest = {
  email: string;
  display_name: string | null;
  user_id: string | null;
  contact_id: string | null;
  source: 'member' | 'contact' | 'email';
  is_optional: boolean;
};

/**
 * Resolve identities server-side; never trust a client-supplied email for a
 * member or contact. A contact resolves to its stored address only for a
 * caller who may see contact emails, so an invite cannot read an address the
 * people search hides from that caller.
 */
export async function resolveGuests(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  inputs: GuestInput[],
  policy: GuestEmailPolicy
): Promise<ResolvedGuest[]> {
  const memberIds = inputs.flatMap((g) =>
    g.source === 'member' ? [g.userId] : []
  );
  const contactIds = inputs.flatMap((g) =>
    g.source === 'contact' ? [g.contactId] : []
  );
  if (contactIds.length && !contactEmailsVisible(policy))
    throw new InvitationError(
      'Contact email addresses are hidden in this workspace',
      403,
      'contact_email_hidden'
    );

  const [members, contacts] = await Promise.all([
    memberIds.length
      ? sbAdmin
          .from('workspace_members')
          .select(
            'user_id, users!inner(display_name, user_private_details(email))'
          )
          .eq('ws_id', wsId)
          .eq('type', 'MEMBER')
          .in('user_id', memberIds)
      : Promise.resolve({ data: [], error: null }),
    contactIds.length
      ? sbAdmin
          .from('workspace_users')
          .select('id, email, display_name, full_name')
          .eq('ws_id', wsId)
          .in('id', contactIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (members.error) throw members.error;
  if (contacts.error) throw contacts.error;

  const memberMap = new Map<
    string,
    { email: string | null; name: string | null }
  >();
  for (const row of (members.data ?? []) as Array<{
    user_id: string;
    users: {
      display_name: string | null;
      user_private_details:
        | { email: string | null }
        | Array<{ email: string | null }>
        | null;
    } | null;
  }>) {
    const details = row.users?.user_private_details;
    const email = Array.isArray(details) ? details[0]?.email : details?.email;
    memberMap.set(row.user_id, {
      email: email?.trim().toLowerCase() ?? null,
      name: row.users?.display_name ?? null,
    });
  }
  type ContactRow = {
    id: string;
    email: string | null;
    display_name: string | null;
    full_name: string | null;
  };
  const contactMap = new Map(
    ((contacts.data ?? []) as ContactRow[]).map((row) => [row.id, row] as const)
  );

  const resolved: ResolvedGuest[] = [];
  for (const input of inputs) {
    if (input.source === 'member') {
      const member = memberMap.get(input.userId);
      if (!member?.email)
        throw new InvitationError(
          'A selected member cannot be invited',
          400,
          'member_not_found'
        );
      resolved.push({
        email: member.email,
        display_name: member.name,
        user_id: input.userId,
        contact_id: null,
        source: 'member',
        is_optional: input.optional ?? false,
      });
    } else if (input.source === 'contact') {
      const contact = contactMap.get(input.contactId);
      const email = contact?.email?.trim().toLowerCase();
      if (!contact || !email || !z.email().safeParse(email).success)
        throw new InvitationError(
          'A selected contact has no email address',
          400,
          'contact_without_email'
        );
      resolved.push({
        email,
        display_name: contact.display_name || contact.full_name || null,
        user_id: null,
        contact_id: contact.id,
        source: 'contact',
        is_optional: input.optional ?? false,
      });
    } else {
      resolved.push({
        email: input.email,
        display_name: input.name || null,
        user_id: null,
        contact_id: null,
        source: 'email',
        is_optional: input.optional ?? false,
      });
    }
  }
  return resolved;
}

const SOURCE_RANK = { member: 0, contact: 1, email: 2 } as const;

/**
 * One guest per address. An account-linked entry wins over a contact, and a
 * contact over a typed email, so a typed copy of a member's address can never
 * replace the member row that keeps that address hidden.
 */
export function dedupeGuests(guests: ResolvedGuest[]) {
  const unique = new Map<string, ResolvedGuest>();
  for (const guest of guests) {
    const current = unique.get(guest.email);
    if (!current || SOURCE_RANK[guest.source] < SOURCE_RANK[current.source])
      unique.set(guest.email, guest);
  }
  return [...unique.values()];
}

/**
 * The guest count an add reports. When some addresses are hidden from the
 * caller, the count is the number of distinct guests the caller asked for
 * (by member, contact or typed address), so a typed address that matches a
 * hidden guest's address reports the same as any new address.
 */
export function reportedGuestCount(
  requested: ResolvedGuest[],
  inserted: number,
  redacted: boolean
) {
  if (!redacted) return inserted;
  return new Set(
    requested.map((guest) =>
      guest.source === 'member'
        ? `member:${guest.user_id}`
        : guest.source === 'contact'
          ? `contact:${guest.contact_id}`
          : `email:${guest.email}`
    )
  ).size;
}

/**
 * The delivery summary an add reports. When addresses are hidden from the
 * caller, guests the caller asked for that matched an existing guest count as
 * queued, so the summary matches what a new address would report.
 */
export function reportedDelivery(
  delivery: QueueSummary | null,
  unreported: number,
  notify: boolean
): QueueSummary | null {
  if (!notify || unreported <= 0) return delivery;
  const base = delivery ?? {
    queued: 0,
    suppressed: 0,
    throttled: 0,
    duplicates: 0,
  };
  return { ...base, queued: base.queued + unreported };
}
