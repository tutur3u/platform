import type { UpsertMailMailboxMemberPayload } from '@tuturuuu/internal-api';
import { resolveUserFullName } from '@tuturuuu/utils/name-helper';
import { isMissingSchemaError } from '../schema-compat';
import type { MailMailboxMember, MailRouteContext } from '../types';
import { requireMailboxAccess } from './bootstrap';
import { type AnyRecord, privateTable } from './shared';

export type MemberMutationError = {
  code: string;
  error: string;
  ok: false;
  status: number;
};

export type UpsertMailboxMemberResult =
  | {
      auditId: string;
      member: MailMailboxMember;
      ok: true;
    }
  | MemberMutationError;

export type RemoveMailboxMemberResult =
  | {
      auditId: string;
      ok: true;
    }
  | MemberMutationError;

const MEMBER_ERROR_MAP: Record<string, { error: string; status: number }> = {
  forbidden: {
    error: 'You do not have permission to make this membership change',
    status: 403,
  },
  invalid_input: {
    error: 'Invalid membership request',
    status: 400,
  },
  last_catch_all_reader: {
    error:
      'This mailbox is the domain catch-all destination and must keep at least one active reader',
    status: 409,
  },
  last_manager: {
    error:
      'A shared mailbox must keep at least one owner or manager. Assign another manager first.',
    status: 409,
  },
  last_member: {
    error:
      'Cannot remove the last member of a shared mailbox. Add another member first or delete the mailbox to revert it to catch-all routing.',
    status: 409,
  },
  last_owner: {
    error:
      'A shared mailbox must keep at least one owner. Assign another owner first or delete the mailbox.',
    status: 409,
  },
  not_found: {
    error: 'Member or mailbox not found',
    status: 404,
  },
  target_ineligible: {
    error: 'This account is not eligible for membership on this mailbox',
    status: 409,
  },
};

function mapMemberError(code: string): MemberMutationError {
  const mapped = MEMBER_ERROR_MAP[code] ?? {
    error: 'Unable to update mailbox membership',
    status: 400,
  };
  return {
    code,
    error: mapped.error,
    ok: false,
    status: mapped.status,
  };
}

async function getMailboxMemberProfile(
  admin: AnyRecord,
  userId: string
): Promise<{ email: string | null; fullName: string | null }> {
  const [
    { data: user, error: userError },
    { data: privateDetails, error: privateDetailsError },
  ] = await Promise.all([
    admin.from('users').select('display_name').eq('id', userId).maybeSingle(),
    admin
      .from('user_private_details')
      .select('email, full_name')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (userError) {
    throw new Error(
      `Failed to load mailbox member profile: ${userError.message}`
    );
  }

  if (privateDetailsError) {
    throw new Error(
      `Failed to load mailbox member private profile: ${privateDetailsError.message}`
    );
  }

  return {
    email: privateDetails?.email ?? null,
    fullName:
      resolveUserFullName({
        full_name: privateDetails?.full_name,
        display_name: user?.display_name,
      }) || null,
  };
}

export async function listMailboxMembers({
  ctx,
  mailboxId,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
}) {
  const access = await requireMailboxAccess(ctx, mailboxId);
  if (
    !access ||
    (access.mailbox.type !== 'shared' &&
      !access.mailbox.groupPolicy &&
      !['admin', 'owner'].includes(access.role))
  ) {
    return null;
  }

  const { data: rows, error } = await privateTable(
    access.admin,
    'mail_mailbox_members'
  )
    .select('created_at, role, user_id')
    .eq('mailbox_id', mailboxId)
    .order('created_at', { ascending: true });

  if (error) {
    throw new Error(`Failed to list mailbox members: ${error.message}`);
  }

  return Promise.all(
    (rows ?? []).map(async (row: AnyRecord): Promise<MailMailboxMember> => {
      const profile = await getMailboxMemberProfile(access.admin, row.user_id);

      return {
        createdAt: row.created_at,
        email: profile.email,
        fullName: profile.fullName,
        role: row.role,
        userId: row.user_id,
      };
    })
  );
}

async function resolveTargetUserId(
  admin: AnyRecord,
  domainId: string,
  payload: UpsertMailMailboxMemberPayload
): Promise<string | null> {
  if (payload.userId) return payload.userId;
  if (!payload.email) return null;

  const normalizedEmail = payload.email.trim().toLowerCase();
  const { data: authRows, error: authError } = await (admin as AnyRecord)
    .schema('private')
    .rpc('find_confirmed_readable_user_by_email', {
      p_domain_id: domainId,
      p_email: normalizedEmail,
    });
  if (authError) {
    throw new Error(`Failed to look up target account: ${authError.message}`);
  }
  const authMatch = Array.isArray(authRows) ? authRows[0] : authRows;
  if (authMatch?.user_id) {
    return String(authMatch.user_id);
  }

  const { data: personal, error: mailboxError } = await privateTable(
    admin,
    'mail_mailboxes'
  )
    .select('created_by')
    .eq('address', normalizedEmail)
    .eq('type', 'personal')
    .eq('status', 'active')
    .eq('domain_id', domainId)
    .maybeSingle();
  if (mailboxError) throw mailboxError;
  return personal?.created_by ? String(personal.created_by) : null;
}

export async function upsertMailboxMember({
  ctx,
  mailboxId,
  payload,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
  payload: UpsertMailMailboxMemberPayload;
}): Promise<UpsertMailboxMemberResult> {
  const access = await requireMailboxAccess(ctx, mailboxId, ['admin', 'owner']);
  if (!access) return mapMemberError('forbidden');

  const userId = await resolveTargetUserId(
    access.admin,
    access.mailbox.domainId,
    payload
  );
  if (!userId) return mapMemberError('target_ineligible');

  const { data, error } = await (access.admin as AnyRecord)
    .schema('private')
    .rpc('upsert_mailbox_member_audited', {
      p_actor_id: ctx.user.id,
      p_mailbox_id: mailboxId,
      p_role: payload.role,
      p_target_user_id: userId,
    });

  if (error) {
    throw new Error(`Failed to upsert mailbox member: ${error.message}`);
  }

  const result = data as AnyRecord | null;
  if (result?.error && typeof result.error === 'string') {
    return mapMemberError(result.error);
  }

  const saved = result?.member as AnyRecord | undefined;
  if (!saved?.user_id) {
    return mapMemberError('forbidden');
  }

  const profile = await getMailboxMemberProfile(
    access.admin,
    String(saved.user_id)
  );

  return {
    auditId: String(result?.auditId ?? ''),
    member: {
      createdAt: String(saved.created_at),
      email: profile.email,
      fullName: profile.fullName,
      role: saved.role,
      userId: String(saved.user_id),
    },
    ok: true,
  };
}

export async function removeMailboxMember({
  ctx,
  mailboxId,
  userId,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
  userId: string;
}): Promise<RemoveMailboxMemberResult> {
  const access = await requireMailboxAccess(ctx, mailboxId, ['admin', 'owner']);
  if (!access) return mapMemberError('forbidden');

  const { data, error } = await (access.admin as AnyRecord)
    .schema('private')
    .rpc('remove_mailbox_member_audited', {
      p_actor_id: ctx.user.id,
      p_mailbox_id: mailboxId,
      p_target_user_id: userId,
    });

  if (error) {
    throw new Error(`Failed to remove mailbox member: ${error.message}`);
  }

  const result = data as AnyRecord | null;
  if (result?.error && typeof result.error === 'string') {
    return mapMemberError(result.error);
  }

  if (result?.removed !== true) {
    return mapMemberError('not_found');
  }

  return {
    auditId: String(result.auditId ?? ''),
    ok: true,
  };
}

export type MailboxMemberCandidate = {
  avatarUrl: string | null;
  email: string;
  fullName: string | null;
  userId: string;
};

/**
 * People who can be added to a shared mailbox: root workspace members eligible
 * to read mail on its domain who are not members yet. Only the mailbox's owners
 * may list them; the database repeats that check for the actor.
 */
export async function listMailboxMemberCandidates({
  ctx,
  limit = 20,
  mailboxId,
  query,
}: {
  ctx: MailRouteContext;
  limit?: number;
  mailboxId: string;
  query?: string | null;
}): Promise<MailboxMemberCandidate[] | null> {
  const access = await requireMailboxAccess(ctx, mailboxId, ['owner']);
  if (!access || access.mailbox.type !== 'shared') return null;

  const { data, error } = await (access.admin as AnyRecord)
    .schema('private')
    .rpc('list_mailbox_member_candidates', {
      p_actor_id: ctx.user.id,
      p_limit: limit,
      p_mailbox_id: mailboxId,
      p_query: query?.trim().slice(0, 120) || null,
    });
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw new Error(`Failed to list member candidates: ${error.message}`);
  }

  return ((data ?? []) as AnyRecord[]).map((row) => ({
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    email: String(row.email),
    fullName: row.display_name ? String(row.display_name) : null,
    userId: String(row.user_id),
  }));
}
