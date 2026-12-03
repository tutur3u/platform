import { type MiraWorkspaceAttestation } from './participant-consent';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { workspaceTierRank } from '@tuturuuu/utils/feature-tier-policy';
import type { MiraPayer } from './mira-entitlement';

export type MiraVerifiedIdentity = NonNullable<
  Parameters<typeof isVerifiedTuturuuuStaffSession>[0]
> & {
  id: string;
};

export type MiraAdmissionInput = {
  actor: MiraVerifiedIdentity | null;
  workspaceId: string;
  meetingId: string;
  /** Not an eligibility input: admitted non-members are eligible too. */
  workspaceMember: boolean;
  admitted: boolean;
  explicitEnable: unknown;
  disabled: unknown;
  personalWorkspace: boolean;
  workspaceOwnerId: string | null;
  workspaceAccepted: boolean;
  /**
   * The adapter's current, server-side answer to "does this account's own
   * Personal subscription carry a paid Meet tier with paid hosting enabled".
   * Only the exact value `true` counts; staff do not need it.
   */
  paidAccount?: unknown;
  /**
   * Whether the meeting workspace funds Mira for every admitted participant,
   * from `meetWorkspaceFundsMira`. Only the exact value `true` counts.
   */
  workspaceFunded?: unknown;
};

export type MiraAdmission =
  | {
      allowed: true;
      authority: 'verified-personal' | 'workspace-admin';
      payer: MiraPayer;
    }
  | {
      allowed: false;
      reason:
        | 'disabled'
        | 'identity'
        | 'account'
        | 'membership'
        | 'participation'
        | 'plan'
        | 'workspace';
    };

/** Stored row in private.workspace_mira_audience_attestations. */
export type MiraAttestationRow = {
  ws_id: string;
  audience: string;
  attested_by: string | null;
  attested_at: string;
  terms_version: string | null;
};

/**
 * Maps the server-stored attestation row; anything incomplete is no
 * attestation. Client values and environment defaults never reach here.
 */
export function miraAttestationFromRow(
  row: MiraAttestationRow | null | undefined,
  workspaceId: string
): MiraWorkspaceAttestation | null {
  if (!row || row.ws_id !== workspaceId || !row.attested_by) return null;
  const attestedAt = Date.parse(row.attested_at);
  if (row.audience !== 'adults-only' || !Number.isSafeInteger(attestedAt))
    return null;
  return {
    workspaceId,
    actorId: row.attested_by,
    attestedAt,
    termsVersion: row.terms_version,
    audience: 'adults-only',
  };
}

/**
 * Account eligibility mirrors Meet hosting: verified @tuturuuu.com staff, or
 * a confirmed account whose Personal subscription is Plus, Pro or Enterprise.
 * Workspace audience (18+) remains a separate, workspace-level requirement.
 */
export function miraAccountPayer(
  actor: MiraVerifiedIdentity | null,
  paidAccount: unknown
): MiraPayer | null {
  if (!actor?.id || !actor.email_confirmed_at || !actor.email) return null;
  if (isVerifiedTuturuuuStaffSession(actor)) return 'tuturuuu';
  return paidAccount === true ? 'account' : null;
}

/**
 * The workspace's original creator: the first recorded ownership transfer's
 * previous owner, else the current creator. Transferring a workspace to a
 * staff member therefore never makes it staff-created. `undefined` transfers
 * means the log could not be read, which yields no creator.
 */
export function originalWorkspaceCreatorId(
  currentCreatorId: string | null,
  earliestTransfers:
    | readonly { previous_creator_id: string | null }[]
    | undefined
) {
  if (!earliestTransfers) return null;
  const [first] = earliestTransfers;
  return first ? first.previous_creator_id : currentCreatorId;
}

/**
 * A meeting workspace funds Mira for every admitted participant when it is
 * the root workspace, is on Pro or a higher tier, or was created by verified
 * Tuturuuu staff. Pass the workspace's resolved tier and its original
 * creator's (`originalWorkspaceCreatorId`) current Auth record; a lookup that
 * failed passes nothing and funds nothing.
 */
export function meetWorkspaceFundsMira(input: {
  workspaceId: string;
  tier?: string | null;
  creator?: Parameters<typeof isVerifiedTuturuuuStaffSession>[0];
}) {
  return (
    input.workspaceId === ROOT_WORKSPACE_ID ||
    workspaceTierRank(input.tier) >= workspaceTierRank('PRO') ||
    isVerifiedTuturuuuStaffSession(input.creator)
  );
}

/**
 * Mira is available to any admitted participant (members and non-members)
 * of a meeting whose workspace funds it, and otherwise to verified staff and
 * accounts with a paid Personal plan. A confirmed account, admission and the
 * workspace's 18+ acceptance are always required; consent is checked by the
 * callers. Billing is decided separately and never by this classification.
 */
export function miraDemoAdmission(input: MiraAdmissionInput): MiraAdmission {
  if (input.explicitEnable !== true || input.disabled !== false)
    return { allowed: false, reason: 'disabled' };
  if (!input.actor?.id) return { allowed: false, reason: 'identity' };
  if (!input.workspaceId || !input.meetingId)
    return { allowed: false, reason: 'membership' };
  if (!input.admitted) return { allowed: false, reason: 'participation' };
  if (input.workspaceAccepted !== true)
    return { allowed: false, reason: 'workspace' };
  const confirmed = miraAccountPayer(input.actor, true);
  if (!confirmed) return { allowed: false, reason: 'account' };
  const payer =
    miraAccountPayer(input.actor, input.paidAccount) ??
    (input.workspaceFunded === true ? 'account' : null);
  if (!payer) return { allowed: false, reason: 'plan' };
  // Keep the signed authority label for staff in their own Personal workspace.
  if (
    payer === 'tuturuuu' &&
    input.personalWorkspace &&
    input.workspaceOwnerId === input.actor.id
  )
    return { allowed: true, authority: 'verified-personal', payer };
  return { allowed: true, authority: 'workspace-admin', payer };
}
