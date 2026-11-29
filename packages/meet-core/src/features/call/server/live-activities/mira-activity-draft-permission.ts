import 'server-only';

import { resolveMeetClassRole } from '../class-role';
import type { SignedInMeetCallAccess } from '../room-service';

export async function canDraftMiraActivity(access: SignedInMeetCallAccess) {
  return (
    access.canReadWorkspace &&
    (access.isHost || (await resolveMeetClassRole(access)).coHost)
  );
}
