import 'server-only';
import {
  readMeetAiWorkspaceAcceptance,
  readMeetAiWorkspaceOptIn,
} from '../workspace-acceptance';
import {
  readMiraAdultAttestation,
  readMiraWorkspaceOwnerId,
} from './mira-attestation';

function storedWorkspaceAcceptance(
  workspaceId: string,
  readOwner: () => Promise<string | null>
) {
  return async () => {
    const [attestation, workspaceOwnerId] = await Promise.all([
      readMiraAdultAttestation(workspaceId),
      readOwner(),
    ]);
    return { attestation, workspaceOwnerId };
  };
}

export function readStoredMeetAiWorkspaceAcceptance(
  workspaceId: string,
  readOwner = () => readMiraWorkspaceOwnerId(workspaceId)
) {
  return readMeetAiWorkspaceAcceptance(
    workspaceId,
    storedWorkspaceAcceptance(workspaceId, readOwner)
  );
}

export function readStoredMeetAiWorkspaceOptIn(
  workspaceId: string,
  readOwner = () => readMiraWorkspaceOwnerId(workspaceId)
) {
  return readMeetAiWorkspaceOptIn(
    workspaceId,
    storedWorkspaceAcceptance(workspaceId, readOwner)
  );
}
