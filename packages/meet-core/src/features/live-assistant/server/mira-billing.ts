import 'server-only';
import { z } from 'zod';

declare const meetBillingWorkspace: unique symbol;
export type MeetBillingWorkspaceId = string & {
  readonly [meetBillingWorkspace]: true;
};

/** Resolve billing from the authoritative room record, independently of the requester. */
export function meetAiBillingWorkspaceId(meeting: {
  ws_id: string | null;
}): MeetBillingWorkspaceId {
  return z.uuid().parse(meeting.ws_id) as MeetBillingWorkspaceId;
}
