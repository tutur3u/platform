import type { LiveSessionClaims } from '../../features/live-assistant/contracts';
import { settleLiveBilling, type LiveBillingState } from '../live/billing';
import { liveRoomCommand } from '../live/room';
import type { LiveEnvironment } from '../live/storage';
import {
  mintLiveWorkspaceToken,
  resolveLivePlatformAuth,
} from '../live/workspace-key';
import type { RoomVoiceTicket } from './contracts';

export function roomVoiceClaims(ticket: RoomVoiceTicket): LiveSessionClaims {
  return {
    audience: 'meet-live',
    app: 'meet',
    meetingId: ticket.meetingId,
    sessionId: ticket.id,
    ownerId: ticket.ownerId,
    billingWorkspaceId: ticket.workspaceId,
    mode: 'room',
    expiresAt: ticket.expiresAt,
    eventRoom: ticket.eventRoom,
  };
}

export function roomVoiceBillingClaims(
  ticket: RoomVoiceTicket
): LiveSessionClaims {
  return {
    ...roomVoiceClaims(ticket),
    ownerId: ticket.payer.actorId,
    billingWorkspaceId: ticket.payer.workspaceId,
  };
}

export function roomVoiceRequest<T>(
  env: LiveEnvironment,
  ticket: RoomVoiceTicket,
  action: string,
  data: Record<string, unknown> = {}
) {
  return liveRoomCommand<T>(env, roomVoiceClaims(ticket), ticket, {
    scope: 'meeting-voice',
    sessionId: ticket.id,
    ...data,
    action,
  });
}

export function roomVoiceAdapterRequest<T>(
  env: LiveEnvironment,
  ticket: RoomVoiceTicket,
  data: Record<string, unknown>
) {
  return liveRoomCommand<T>(
    env,
    roomVoiceClaims(ticket),
    ticket,
    data,
    undefined,
    '/room-voice-adapter'
  );
}

/**
 * Settles the session's credit reservation and stores the result: a closed
 * reservation leaves no billing key behind, an open one keeps the new state.
 */
export async function settleRoomVoiceBilling(
  env: LiveEnvironment,
  saved: { ticket: RoomVoiceTicket; billing?: LiveBillingState },
  billing: LiveBillingState,
  close: boolean
) {
  const settled = await settleLiveBilling(
    env,
    roomVoiceBillingClaims(saved.ticket),
    billing,
    close
  );
  if (close && billing.incomplete)
    console.warn('Meet room voice settled with incomplete usage', {
      liveSessionId: billing.id,
      sequence: settled.sequence,
    });
  if (settled.closed) delete saved.billing;
  else saved.billing = settled;
  return settled;
}

/**
 * The provider credential for a room voice session: the workspace's own key
 * through the broker for a workspace-key payer, otherwise the platform key.
 */
export async function roomVoiceProviderAuth(
  env: LiveEnvironment,
  ticket: RoomVoiceTicket
) {
  if (ticket.payer.kind !== 'workspace_key') {
    return resolveLivePlatformAuth(
      env,
      ticket.payer.workspaceId,
      ticket.payer.actorId,
      'meet_room_voice'
    );
  }
  if (!ticket.keyRef) throw new Error('Room voice provider unavailable');
  const apiKey = await mintLiveWorkspaceToken(env.AI_PROVIDER_BROKER, {
    wsId: ticket.workspaceId,
    actorId: ticket.ownerId,
    keyRef: ticket.keyRef,
    feature: 'meet_room_voice',
  });
  return { apiKey, ephemeral: true };
}
