import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import type { MailMailbox, MailRouteContext } from '../types';
import {
  type AnyRecord,
  ensureSystemLabels,
  getAdminClient,
  toMailbox,
} from './shared';

export type SharedMailboxMutationError = {
  code: string;
  error: string;
  ok: false;
  status: number;
};

export type CreateSharedMailboxResult =
  | {
      auditId: string;
      mailbox: MailMailbox;
      ok: true;
    }
  | SharedMailboxMutationError;

export type DeleteSharedMailboxResult =
  | {
      address: string;
      auditId: string;
      deleted: true;
      mailboxId: string;
      ok: true;
    }
  | SharedMailboxMutationError;

const CREATE_ERROR_MAP: Record<string, { error: string; status: number }> = {
  account_owns_address: {
    error: 'This address already belongs to an existing Tuturuuu account',
    status: 409,
  },
  address_exists: {
    error: 'A mailbox with this address already exists',
    status: 409,
  },
  address_reserved: {
    error: 'This address is reserved for a managed staff account',
    status: 409,
  },
  domain_unavailable: {
    error: 'The tuturuuu.com mail domain is currently unavailable',
    status: 409,
  },
  forbidden: {
    error: 'Only root workspace administrators can create shared mailboxes',
    status: 403,
  },
  invalid_address: {
    error: 'Enter a valid @tuturuuu.com email address',
    status: 400,
  },
  invalid_display_name: {
    error: 'Display name must be 160 characters or fewer',
    status: 400,
  },
};

const DELETE_ERROR_MAP: Record<string, { error: string; status: number }> = {
  catch_all_target: {
    error:
      'Reassign the domain catch-all destination before deleting this mailbox',
    status: 409,
  },
  employee_mailbox: {
    error: 'Managed employee mailboxes cannot be deleted here',
    status: 409,
  },
  forbidden: {
    error: 'Only a shared mailbox owner or root administrator can delete it',
    status: 403,
  },
  invalid_input: {
    error: 'Invalid mailbox identifier',
    status: 400,
  },
  not_found: {
    error: 'Mailbox not found',
    status: 404,
  },
  not_shared_mailbox: {
    error: 'Only shared mailboxes can be deleted',
    status: 409,
  },
};

export async function canCreateSharedMailbox(
  admin: AnyRecord,
  userId: string
): Promise<boolean> {
  try {
    const [{ data: isOrgMember }, { data: hasAdmin }] = await Promise.all([
      admin.rpc('is_org_member', {
        _org_id: ROOT_WORKSPACE_ID,
        _user_id: userId,
      }),
      admin.rpc('has_workspace_permission', {
        p_permission: 'admin',
        p_user_id: userId,
        p_ws_id: ROOT_WORKSPACE_ID,
      }),
    ]);
    return isOrgMember === true && hasAdmin === true;
  } catch {
    return false;
  }
}

export async function createSharedMailbox({
  ctx,
  payload,
}: {
  ctx: MailRouteContext;
  payload: { address: string; displayName?: string };
}): Promise<CreateSharedMailboxResult> {
  const admin = await getAdminClient(ctx.readBudget);
  const { data, error } = await (admin as AnyRecord)
    .schema('private')
    .rpc('create_shared_mailbox', {
      p_actor_id: ctx.user.id,
      p_address: payload.address,
      p_display_name: payload.displayName ?? null,
    });

  if (error) {
    throw new Error(`Failed to create shared mailbox: ${error.message}`);
  }

  const result = data as AnyRecord | null;
  if (result?.error && typeof result.error === 'string') {
    const mapped = CREATE_ERROR_MAP[result.error] ?? {
      error: 'Unable to create shared mailbox',
      status: 400,
    };
    return {
      code: result.error,
      error: mapped.error,
      ok: false,
      status: mapped.status,
    };
  }

  const mailboxRow = result?.mailbox as AnyRecord | undefined;
  if (!mailboxRow?.id) {
    throw new Error('Failed to create shared mailbox: empty response');
  }

  await ensureSystemLabels(admin, String(mailboxRow.id));

  return {
    auditId: String(result?.auditId ?? ''),
    mailbox: toMailbox(mailboxRow, 'owner'),
    ok: true,
  };
}

export async function deleteSharedMailbox({
  ctx,
  mailboxId,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
}): Promise<DeleteSharedMailboxResult> {
  const admin = await getAdminClient(ctx.readBudget);
  const { data, error } = await (admin as AnyRecord)
    .schema('private')
    .rpc('delete_shared_mailbox', {
      p_actor_id: ctx.user.id,
      p_mailbox_id: mailboxId,
    });

  if (error) {
    throw new Error(`Failed to delete shared mailbox: ${error.message}`);
  }

  const result = data as AnyRecord | null;
  if (result?.error && typeof result.error === 'string') {
    const mapped = DELETE_ERROR_MAP[result.error] ?? {
      error: 'Unable to delete shared mailbox',
      status: 400,
    };
    return {
      code: result.error,
      error: mapped.error,
      ok: false,
      status: mapped.status,
    };
  }

  if (result?.deleted !== true) {
    throw new Error('Failed to delete shared mailbox: unexpected response');
  }

  return {
    address: String(result.address ?? ''),
    auditId: String(result.auditId ?? ''),
    deleted: true,
    mailboxId: String(result.mailboxId ?? mailboxId),
    ok: true,
  };
}
