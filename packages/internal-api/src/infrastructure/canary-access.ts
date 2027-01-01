import { getInternalApiClient, type InternalApiClientOptions } from '../client';

// Who may use desktop Canary. The team may without an invitation, unless
// blocked; everybody else needs one and accepts it themselves.

export interface CanaryInvitationView {
  id: string;
  email: string;
  state: 'invited' | 'active' | 'ended';
  invitedAt: string;
  acceptedAt: string | null;
  /** Until then it can be accepted, and afterwards used. */
  openUntil: string;
  endsAt: string;
  endedAt: string | null;
}

export interface CanaryBlockView {
  id: string;
  email: string;
  blockedAt: string;
}

export interface ListCanaryAccessResponse {
  items: CanaryInvitationView[];
  more: boolean;
  blocks: CanaryBlockView[];
}

/** The caller makes the ID of a new entry, so a repeated request adds one. */
export type CanaryAccessChange =
  | { action: 'invite'; id: string; email: string; endsOn: string }
  | { action: 'block'; id: string; email: string }
  | { action: 'end' | 'forget' | 'unblock'; id: string };

const PATH = '/api/v1/infrastructure/canary-access';

export function listCanaryAccess(
  before?: { invitedAt: string; id: string },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ListCanaryAccessResponse>(PATH, {
    cache: 'no-store',
    query: before && { before: before.invitedAt, beforeId: before.id },
  });
}

export function changeCanaryAccess(
  change: CanaryAccessChange,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ ok: true }>(PATH, {
    method: 'POST',
    body: JSON.stringify(change),
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
  });
}
