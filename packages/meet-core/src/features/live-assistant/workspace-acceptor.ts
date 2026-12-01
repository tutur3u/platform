import type { MiraWorkspaceAttestation } from './participant-consent';

/** Current-role lookups for the account that recorded the acceptance. */
export type MiraAcceptorChecks = {
  /** A current workspace admin (the creator counts as one). */
  isWorkspaceAdmin: (userId: string) => Promise<boolean>;
  /** A current, verified Tuturuuu staff account. */
  isVerifiedStaff: (userId: string) => Promise<boolean>;
};

/**
 * Whether a workspace 18+ and terms acceptance recorded by someone other
 * than the current owner still counts: its actor must still be a workspace
 * admin or verified staff when the gate reads it. A failed lookup counts as
 * no, so the gate stays closed.
 */
export async function miraAcceptorEligible(
  attestation: Pick<MiraWorkspaceAttestation, 'actorId'> | null,
  workspaceOwnerId: string | null,
  checks: MiraAcceptorChecks | (() => MiraAcceptorChecks)
) {
  const actorId = attestation?.actorId;
  if (!actorId || actorId === workspaceOwnerId) return false;
  try {
    const lookup = typeof checks === 'function' ? checks() : checks;
    const [admin, staff] = await Promise.all([
      lookup.isWorkspaceAdmin(actorId),
      lookup.isVerifiedStaff(actorId),
    ]);
    return admin === true || staff === true;
  } catch {
    return false;
  }
}
