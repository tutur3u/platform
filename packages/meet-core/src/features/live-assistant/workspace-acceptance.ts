import { MIRA_WORKSPACE_TERMS_VERSION } from '@tuturuuu/internal-api/workspace-configs';
import {
  hasMiraAdultAttestation,
  type MiraWorkspaceAttestation,
} from './participant-consent';

/** Public refusal code for missing and unreadable workspace acceptance. */
export const MIRA_WORKSPACE_UNAVAILABLE = 'MIRA_WORKSPACE_UNAVAILABLE';

/**
 * Validate current, server-read workspace acceptance. The reader must resolve
 * the workspace owner and acceptance from authoritative storage.
 */
export async function readMeetAiWorkspaceAcceptance(
  workspaceId: string,
  read: () => Promise<{
    workspaceOwnerId: string | null;
    attestation: MiraWorkspaceAttestation | null;
  }>
): Promise<'accepted' | 'missing' | 'unreadable'> {
  try {
    const stored = await read();
    return stored.attestation?.termsVersion === MIRA_WORKSPACE_TERMS_VERSION &&
      hasMiraAdultAttestation({ workspaceId, ...stored })
      ? 'accepted'
      : 'missing';
  } catch {
    return 'unreadable';
  }
}
