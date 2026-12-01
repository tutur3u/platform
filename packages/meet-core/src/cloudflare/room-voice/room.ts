import type { LiveSessionClaims } from '../../features/live-assistant/contracts';
import { liveRoomCommand } from '../live/room';
import type { LiveEnvironment } from '../live/storage';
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
