import { MIRA_WORKSPACE_TERMS_VERSION } from '@tuturuuu/internal-api/workspace-configs';
import {
  hasMiraAdultAttestation,
  type MiraWorkspaceAttestation,
} from './participant-consent';

/** Public refusal code for missing and unreadable workspace acceptance. */
export const MIRA_WORKSPACE_UNAVAILABLE = 'MIRA_WORKSPACE_UNAVAILABLE';

type WorkspaceOptIn =
  | 'accepted'
  | 'owner_must_enable'
  | 'terms_required'
  | 'unreadable';

type ReadWorkspaceAcceptance = () => Promise<{
  workspaceOwnerId: string | null;
  attestation: MiraWorkspaceAttestation | null;
  /** See `hasMiraAdultAttestation`. */
  acceptorEligible?: boolean;
}>;

export async function readMeetAiWorkspaceOptIn(
  workspaceId: string,
  read: ReadWorkspaceAcceptance
): Promise<WorkspaceOptIn> {
  try {
    const stored = await read();
    if (!hasMiraAdultAttestation({ workspaceId, ...stored }))
      return 'owner_must_enable';
    return stored.attestation?.termsVersion === MIRA_WORKSPACE_TERMS_VERSION
      ? 'accepted'
      : 'terms_required';
  } catch {
    return 'unreadable';
  }
}

export async function readMeetAiWorkspaceAcceptance(
  workspaceId: string,
  read: ReadWorkspaceAcceptance
): Promise<'accepted' | 'missing' | 'unreadable'> {
  const optIn = await readMeetAiWorkspaceOptIn(workspaceId, read);
  return optIn === 'accepted' || optIn === 'unreadable' ? optIn : 'missing';
}
