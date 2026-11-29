import 'server-only';
import { readMeetAiWorkspaceAcceptance } from '../workspace-acceptance';
import {
  readMiraAdultAttestation,
  readMiraWorkspaceOwnerId,
} from './mira-attestation';

export function readStoredMeetAiWorkspaceAcceptance(
  workspaceId: string,
  readOwner = () => readMiraWorkspaceOwnerId(workspaceId)
) {
  return readMeetAiWorkspaceAcceptance(workspaceId, async () => {
    const [attestation, workspaceOwnerId] = await Promise.all([
      readMiraAdultAttestation(workspaceId),
      readOwner(),
    ]);
    return { attestation, workspaceOwnerId };
  });
}
