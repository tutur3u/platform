export type InboundMailboxStatus =
  | 'active'
  | 'archived'
  | 'disabled'
  | 'quarantined';

export type InboundMailboxType = 'personal' | 'shared';
export type MailboxMemberRole = 'owner' | 'admin' | 'sender' | 'viewer';

export type InboundMailboxCandidate = {
  address: string;
  id: string;
  readableMemberCount: number;
  status: InboundMailboxStatus;
  totalMemberCount?: number;
  type: InboundMailboxType;
};

export type InboundAccountCandidate = {
  address: string;
  readable: boolean;
  userId: string;
};

export type CatchAllLabel = {
  name: string;
  slug: string;
};

export type EmployeeRouteReason =
  | 'active'
  | 'integrity'
  | 'offboarded'
  | 'preflight'
  | 'provisioning'
  | 'suspended';

export type InboundRoutingInput = {
  catchAll: {
    enabled: boolean;
    mailbox: InboundMailboxCandidate | null;
  };
  employeeManaged?: {
    mailbox: InboundMailboxCandidate | null;
    managed: boolean;
    reason?: EmployeeRouteReason | null;
  };
  existingAccount: InboundAccountCandidate | null;
  existingMailbox: InboundMailboxCandidate | null;
  recipient: string;
};

export type InboundRoutingDecision =
  | {
      kind: 'shared';
      mailboxId: string;
      readableMemberCount: number;
      route: 'exact';
    }
  | {
      kind: 'personal';
      mailboxId: string;
      readableMemberCount: number;
      route: 'exact';
    }
  | {
      kind: 'provision_personal';
      readableMemberCount: 1;
      route: 'exact';
      userId: string;
    }
  | {
      catchAllLabel: CatchAllLabel | null;
      kind: 'catch_all';
      mailboxId: string;
      readableMemberCount: number;
      route: 'catch_all';
    };

export type MailboxMemberSnapshot = {
  readable: boolean;
  role: MailboxMemberRole;
  userId: string;
};

export function formatFormerEmployeeLabel(address: string): CatchAllLabel {
  const localPart = (address.trim().toLowerCase().split('@')[0] ?? 'unknown')
    .trim()
    .slice(0, 64);
  const safeLocal = localPart || 'unknown';
  const slugPart = safeLocal
    .normalize('NFKD')
    .replaceAll(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-|-$/gu, '')
    .slice(0, 72);

  return {
    name: `former: ${safeLocal}`,
    slug: `former-${slugPart || 'unknown'}`,
  };
}

function isReadableActiveMailbox(
  mailbox: InboundMailboxCandidate | null | undefined
): mailbox is InboundMailboxCandidate {
  return Boolean(
    mailbox && mailbox.status === 'active' && mailbox.readableMemberCount >= 1
  );
}

/**
 * Pure 3-tier inbound routing law for `<addr>@tuturuuu.com`:
 * 1. Active shared mailbox with >= 1 active readable member -> deliver to it.
 * 2. Else existing active Tuturuuu account / active personal mailbox with >= 1
 *    active readable member -> deliver to that account (auto-provisioning a
 *    personal mailbox when no mailbox row exists yet).
 * 3. Else active catch-all destination with >= 1 active readable member ->
 *    deliver to catch-all (tagging offboarded/reserved employee addresses as
 *    `former: <local-part>`).
 */
export function decideInboundRoute(
  input: InboundRoutingInput
): InboundRoutingDecision | null {
  const isManagedEmployee = Boolean(input.employeeManaged?.managed);

  if (isManagedEmployee) {
    if (isReadableActiveMailbox(input.employeeManaged?.mailbox)) {
      return {
        kind: 'personal',
        mailboxId: input.employeeManaged.mailbox.id,
        readableMemberCount: input.employeeManaged.mailbox.readableMemberCount,
        route: 'exact',
      };
    }
    // Only pre-flight reservations and offboarded employees route to catch-all.
    // Active employees with a transient suspension or integrity anomaly fail
    // closed so private mail never leaks to catch-all.
    const reason = input.employeeManaged?.reason;
    const allowCatchAllFallback =
      reason === 'preflight' || reason === 'offboarded';
    if (
      allowCatchAllFallback &&
      input.catchAll.enabled &&
      isReadableActiveMailbox(input.catchAll.mailbox)
    ) {
      return {
        catchAllLabel: formatFormerEmployeeLabel(input.recipient),
        kind: 'catch_all',
        mailboxId: input.catchAll.mailbox.id,
        readableMemberCount: input.catchAll.mailbox.readableMemberCount,
        route: 'catch_all',
      };
    }
    return null;
  }

  if (
    input.existingMailbox?.type === 'shared' &&
    isReadableActiveMailbox(input.existingMailbox)
  ) {
    return {
      kind: 'shared',
      mailboxId: input.existingMailbox.id,
      readableMemberCount: input.existingMailbox.readableMemberCount,
      route: 'exact',
    };
  }

  const existingPersonal = input.existingMailbox;
  if (
    existingPersonal?.type === 'personal' &&
    existingPersonal.status === 'active'
  ) {
    if (existingPersonal.readableMemberCount >= 1) {
      return {
        kind: 'personal',
        mailboxId: existingPersonal.id,
        readableMemberCount: existingPersonal.readableMemberCount,
        route: 'exact',
      };
    }
    // Fail closed when an active personal mailbox still has assigned members
    // (e.g. owner temporarily banned or failing staff verification) or when
    // total membership is unknown, so private account mail never leaks to
    // catch-all. Only a confirmed 0-member personal mailbox falls back.
    const totalMembers =
      existingPersonal.totalMemberCount ??
      Math.max(existingPersonal.readableMemberCount, 1);
    if (totalMembers >= 1) {
      return null;
    }
  }

  if (!input.existingMailbox && input.existingAccount?.readable) {
    return {
      kind: 'provision_personal',
      readableMemberCount: 1,
      route: 'exact',
      userId: input.existingAccount.userId,
    };
  }

  if (
    input.catchAll.enabled &&
    isReadableActiveMailbox(input.catchAll.mailbox)
  ) {
    return {
      catchAllLabel: null,
      kind: 'catch_all',
      mailboxId: input.catchAll.mailbox.id,
      readableMemberCount: input.catchAll.mailbox.readableMemberCount,
      route: 'catch_all',
    };
  }

  return null;
}

export function canRemoveMailboxMember({
  isCatchAllTarget,
  mailboxStatus,
  mailboxType,
  members,
  targetUserId,
}: {
  isCatchAllTarget: boolean;
  mailboxStatus: InboundMailboxStatus;
  mailboxType: InboundMailboxType;
  members: readonly MailboxMemberSnapshot[];
  targetUserId: string;
}):
  | { ok: true }
  | {
      code:
        | 'last_catch_all_reader'
        | 'last_manager'
        | 'last_member'
        | 'last_owner'
        | 'not_found';
      ok: false;
    } {
  const target = members.find((member) => member.userId === targetUserId);
  if (!target) return { code: 'not_found', ok: false };
  if (mailboxStatus !== 'active') return { ok: true };

  const remaining = members.filter((member) => member.userId !== targetUserId);
  const remainingReadable = remaining.filter((member) => member.readable);

  if (isCatchAllTarget && remainingReadable.length < 1) {
    return { code: 'last_catch_all_reader', ok: false };
  }

  if (mailboxType === 'shared') {
    if (
      remaining.length < 1 ||
      (target.readable && remainingReadable.length < 1)
    ) {
      return { code: 'last_member', ok: false };
    }
    if (
      target.role === 'owner' &&
      target.readable &&
      !remainingReadable.some((member) => member.role === 'owner')
    ) {
      return { code: 'last_owner', ok: false };
    }
    if (
      (target.role === 'owner' || target.role === 'admin') &&
      target.readable &&
      !remainingReadable.some(
        (member) => member.role === 'owner' || member.role === 'admin'
      )
    ) {
      return { code: 'last_manager', ok: false };
    }
  }

  return { ok: true };
}

export function canUpdateMailboxMemberRole({
  mailboxStatus,
  mailboxType,
  members,
  nextRole,
  targetUserId,
}: {
  mailboxStatus: InboundMailboxStatus;
  mailboxType: InboundMailboxType;
  members: readonly MailboxMemberSnapshot[];
  nextRole: MailboxMemberRole;
  targetUserId: string;
}):
  | { ok: true }
  | { code: 'last_manager' | 'last_owner' | 'not_found'; ok: false } {
  const target = members.find((member) => member.userId === targetUserId);
  if (!target) return { code: 'not_found', ok: false };
  if (mailboxStatus !== 'active' || mailboxType !== 'shared') {
    return { ok: true };
  }

  const othersReadable = members.filter(
    (member) => member.userId !== targetUserId && member.readable
  );

  if (
    target.role === 'owner' &&
    nextRole !== 'owner' &&
    target.readable &&
    !othersReadable.some((member) => member.role === 'owner')
  ) {
    return { code: 'last_owner', ok: false };
  }

  if (
    (target.role === 'owner' || target.role === 'admin') &&
    nextRole !== 'owner' &&
    nextRole !== 'admin' &&
    target.readable &&
    !othersReadable.some(
      (member) => member.role === 'owner' || member.role === 'admin'
    )
  ) {
    return { code: 'last_manager', ok: false };
  }

  return { ok: true };
}

export function canSetCatchAllTarget({
  enabled,
  targetMailbox,
}: {
  enabled: boolean;
  targetMailbox: InboundMailboxCandidate | null;
}):
  | { ok: true }
  | { code: 'inactive_mailbox' | 'no_readable_members'; ok: false } {
  if (!enabled) return { ok: true };
  if (!targetMailbox || targetMailbox.status !== 'active') {
    return { code: 'inactive_mailbox', ok: false };
  }
  if (targetMailbox.readableMemberCount < 1) {
    return { code: 'no_readable_members', ok: false };
  }
  return { ok: true };
}
