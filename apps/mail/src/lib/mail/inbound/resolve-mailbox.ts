import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import { safeLogUuid } from '../log-safety';
import { isSignInEmail, type SenderDetails } from './automatic-sender';
import { normalizeAddress } from './parser';
import { ensureMailboxForRecipient } from './provision';
import {
  type CatchAllLabel,
  decideInboundRoute,
  type EmployeeRouteReason,
  type InboundAccountCandidate,
  type InboundMailboxCandidate,
} from './routing';
import type { AnyRecord } from './types';

function privateTable(client: AnyRecord, table: string) {
  return client.schema('private').from(table);
}

function isMissingRpcError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  return code === 'PGRST202' || code === '42883';
}

type MailboxMemberCounts = {
  readable: number;
  total: number;
};

async function loadReadableMemberCounts(
  admin: AnyRecord,
  mailboxIds: string[]
): Promise<Map<string, MailboxMemberCounts>> {
  const uniqueIds = [...new Set(mailboxIds.filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const { data, error } = await admin
    .schema('private')
    .rpc('mail_mailbox_readable_counts', {
      p_mailbox_ids: uniqueIds,
    });
  if (error) {
    // Defense-in-depth during rolling rollout: if the new RPC has not yet been
    // applied, fall back to counting membership rows rather than bouncing mail.
    if (isMissingRpcError(error)) {
      console.warn(
        '[mail] mail_mailbox_readable_counts RPC unavailable; falling back to membership counts'
      );
      const { data: rows, error: rowsError } = await privateTable(
        admin,
        'mail_mailbox_members'
      )
        .select('mailbox_id')
        .in('mailbox_id', uniqueIds);
      if (rowsError) {
        throw new Error('Failed to verify mailbox readable members');
      }
      const counts = new Map<string, MailboxMemberCounts>();
      for (const row of (rows ?? []) as AnyRecord[]) {
        const id = String(row.mailbox_id);
        const current = counts.get(id) ?? { readable: 0, total: 0 };
        counts.set(id, {
          readable: current.readable + 1,
          total: current.total + 1,
        });
      }
      return counts;
    }
    throw new Error('Failed to verify mailbox readable members');
  }
  if (!Array.isArray(data)) {
    throw new Error('Failed to verify mailbox readable members');
  }

  return new Map<string, MailboxMemberCounts>(
    data.map((row: AnyRecord) => {
      const readable = Number(row.readable_member_count ?? 0);
      const total =
        row.total_member_count !== undefined && row.total_member_count !== null
          ? Number(row.total_member_count)
          : Math.max(readable, 1);
      return [String(row.mailbox_id), { readable, total }];
    })
  );
}

async function lookupConfirmedReadableAccount(
  admin: AnyRecord,
  address: string,
  domainId: string
): Promise<InboundAccountCandidate | null> {
  const { data, error } = await admin
    .schema('private')
    .rpc('find_confirmed_readable_user_by_email', {
      p_domain_id: domainId,
      p_email: address,
    });
  if (error) {
    if (isMissingRpcError(error)) {
      console.warn(
        '[mail] find_confirmed_readable_user_by_email RPC unavailable; skipping pre-provision lookup'
      );
      return null;
    }
    throw new Error('Failed to look up confirmed mail account');
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.user_id) return null;
  return {
    address,
    readable: true,
    userId: String(row.user_id),
  };
}

function toCandidate(
  row: AnyRecord | null | undefined,
  counts: MailboxMemberCounts | undefined
): InboundMailboxCandidate | null {
  if (!row?.id) return null;
  return {
    address: String(row.address ?? ''),
    id: String(row.id),
    readableMemberCount: counts?.readable ?? 0,
    status: (row.status ?? 'disabled') as InboundMailboxCandidate['status'],
    totalMemberCount: counts?.total ?? 0,
    type: (row.type ?? 'personal') as InboundMailboxCandidate['type'],
  };
}

export type ResolvedInboundMailbox = {
  catchAllLabel?: CatchAllLabel | null;
  mailbox: AnyRecord;
  route: 'catch_all' | 'exact';
};

export async function resolveInboundMailbox({
  admin,
  canonicalDomainId,
  canonicalRecipient,
  ingressDomainId = canonicalDomainId,
  provisionInternalUser = true,
  email,
}: {
  admin: AnyRecord;
  canonicalDomainId: string;
  canonicalRecipient: string;
  ingressDomainId?: string;
  provisionInternalUser?: boolean;
  /** The email to deliver, if there is one already. */
  email?: SenderDetails;
}): Promise<ResolvedInboundMailbox | null> {
  const normalizedRecipient = normalizeAddress(canonicalRecipient);

  let employeeManaged: {
    mailboxRow: AnyRecord | null;
    managed: boolean;
    reason: EmployeeRouteReason | null;
  } = {
    mailboxRow: null,
    managed: false,
    reason: null,
  };
  if (isExactTuturuuuDotComEmail(normalizedRecipient)) {
    const { data: employee, error } = await admin
      .schema('private')
      .rpc('employee_inbound_mailbox', {
        p_email: normalizedRecipient,
        p_domain_id: canonicalDomainId,
      });
    if (error || (employee?.managed !== true && employee?.managed !== false)) {
      throw new Error('Failed to resolve managed inbound mailbox');
    }
    employeeManaged = {
      mailboxRow: (employee.mailbox as AnyRecord | null) ?? null,
      managed: employee.managed,
      reason:
        typeof employee.reason === 'string'
          ? (employee.reason as EmployeeRouteReason)
          : null,
    };
  }

  const [
    { data: exactRow, error: exactError },
    { data: ingressDomain, error: domainError },
  ] = await Promise.all([
    employeeManaged.managed
      ? Promise.resolve({ data: null, error: null })
      : privateTable(admin, 'mail_mailboxes')
          .select('*')
          .eq('address', normalizedRecipient)
          .eq('domain_id', canonicalDomainId)
          .maybeSingle(),
    privateTable(admin, 'mail_domains')
      .select('*')
      .eq('id', ingressDomainId)
      .maybeSingle(),
  ]);
  if (exactError) throw exactError;
  if (domainError) throw domainError;

  let catchAllRow: AnyRecord | null = null;
  if (ingressDomain?.catch_all_enabled && ingressDomain.catch_all_mailbox_id) {
    const allowedDomainIds = ingressDomain.catch_all_domain_id
      ? [canonicalDomainId, ingressDomain.catch_all_domain_id]
      : [canonicalDomainId];
    const { data: fallback, error: fallbackError } = await privateTable(
      admin,
      'mail_mailboxes'
    )
      .select('*')
      .eq('id', ingressDomain.catch_all_mailbox_id)
      .in('domain_id', allowedDomainIds)
      .eq('status', 'active')
      .maybeSingle();
    if (fallbackError) throw fallbackError;
    catchAllRow = fallback ?? null;
  }

  const candidateIds = [
    employeeManaged.mailboxRow?.id,
    exactRow?.status === 'active' ? exactRow.id : null,
    catchAllRow?.id,
  ].filter((value): value is string => Boolean(value));

  const readableCounts = await loadReadableMemberCounts(admin, candidateIds);

  const employeeMailboxCandidate = toCandidate(
    employeeManaged.mailboxRow,
    employeeManaged.mailboxRow?.id
      ? readableCounts.get(String(employeeManaged.mailboxRow.id))
      : undefined
  );
  const existingMailboxCandidate = toCandidate(
    exactRow,
    exactRow?.id ? readableCounts.get(String(exactRow.id)) : undefined
  );
  const catchAllCandidate = toCandidate(
    catchAllRow,
    catchAllRow?.id ? readableCounts.get(String(catchAllRow.id)) : undefined
  );

  if (exactRow && exactRow.status !== 'active') {
    console.warn('[mail] inbound recipient mailbox is not active', {
      mailboxId: safeLogUuid(exactRow.id),
    });
  }

  // Only check for an unprovisioned confirmed Auth account when no mailbox row
  // exists for this address (and it is not managed by employee lifecycle).
  // For @tuturuuu.com addresses, gate provisioning on domain-aware readability
  // so QA or unverified accounts never receive an unreadable mailbox.
  let existingAccount: InboundAccountCandidate | null = null;
  if (!employeeManaged.managed && !exactRow) {
    if (provisionInternalUser) {
      const eligible = isExactTuturuuuDotComEmail(normalizedRecipient)
        ? await lookupConfirmedReadableAccount(
            admin,
            normalizedRecipient,
            canonicalDomainId
          )
        : { address: normalizedRecipient, readable: true, userId: '' };
      if (eligible) {
        const provisioned = await ensureMailboxForRecipient(
          admin,
          normalizedRecipient,
          canonicalDomainId
        );
        if (provisioned) {
          return { mailbox: provisioned, route: 'exact' };
        }
      }
    } else {
      existingAccount = await lookupConfirmedReadableAccount(
        admin,
        normalizedRecipient,
        canonicalDomainId
      );
    }
  }

  const decision = decideInboundRoute({
    catchAll: {
      enabled: Boolean(ingressDomain?.catch_all_enabled),
      mailbox: catchAllCandidate,
    },
    employeeManaged: {
      mailbox: employeeMailboxCandidate,
      managed: employeeManaged.managed,
      reason: employeeManaged.reason,
    },
    existingAccount,
    existingMailbox: existingMailboxCandidate,
    recipient: normalizedRecipient,
  });

  if (!decision) return null;

  if (decision.kind === 'shared' || decision.kind === 'personal') {
    const targetRow =
      employeeManaged.managed &&
      employeeManaged.mailboxRow?.id === decision.mailboxId
        ? employeeManaged.mailboxRow
        : exactRow;
    return targetRow ? { mailbox: targetRow, route: 'exact' } : null;
  }

  if (decision.kind === 'provision_personal') {
    // Only reached during read-only domain_check when no mailbox row exists
    // yet for a confirmed active account.
    return {
      mailbox: {
        address: normalizedRecipient,
        domain_id: canonicalDomainId,
        id: null,
        status: 'active',
        type: 'personal',
      },
      route: 'exact',
    };
  }

  if (catchAllRow && email && (await isSignInEmail(admin, email))) {
    console.warn('[mail] sign-in email is not delivered to the catch-all', {
      domainId: safeLogUuid(ingressDomainId),
    });
    return null;
  }

  return catchAllRow
    ? {
        catchAllLabel: decision.catchAllLabel,
        mailbox: catchAllRow,
        route: 'catch_all',
      }
    : null;
}
