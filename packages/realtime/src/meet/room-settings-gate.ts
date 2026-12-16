import {
  passesMeetAiOperatorControls,
  type MeetAiGateEnv,
} from './ai-workspace-gate';
import { verifyBoardPresenceClaim } from './board-presence';
import { changesEventRoomPolicy } from './event-room-controls';
import { meetClassFeatures } from './class-features';
import type { MeetRealtimeClientMessage } from './messages';
import { canEnableMeetClassViewers } from './permissions';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomCommand } from './room';
import { roomParticipantMaximum, type RoomBudget } from './room-budget';
import { enablesNoteSharing } from './room-controls';
import { stampMeetJoinQr } from './room-join-qr';
import {
  type MeetRoomSettings,
  parseMeetRoomSettingsPatch,
} from './room-options';

/**
 * The authoritative room-state settings write. Only the host may patch, and
 * turning note sharing on follows the Meet AI workspace gate;
 * turning it off is always allowed.
 */
export function resolveRoomSettingsPatch(
  body: unknown,
  current: MeetRoomSettings | undefined,
  token: MeetRealtimeTokenPayload,
  env: MeetAiGateEnv,
  /** The running room's limits, which a newer token never raises. */
  budget?: RoomBudget
): MeetRoomSettings | Response {
  if (token.role !== 'host') return new Response('Forbidden', { status: 403 });
  if (body && typeof body === 'object' && changesEventRoomPolicy(token, body))
    return new Response('Event room policy is managed by platform admins', {
      status: 403,
    });
  const patch = parseMeetRoomSettingsPatch(body, current);
  if (!patch.success) return new Response('Invalid settings', { status: 400 });
  if (
    patch.data.viewersByDefault !== current?.viewersByDefault &&
    !canEnableMeetClassViewers(token)
  )
    return new Response('Class viewer mode exceeds plan', { status: 403 });
  // Only the changed settings are checked: a size the room already holds may
  // exceed a plan that has since changed.
  const changed = body as Partial<MeetRoomSettings>;
  const maximum = roomParticipantMaximum(budget, token);
  if (
    (changed.maxParticipants !== undefined ||
      changed.admissionClosed !== undefined) &&
    (!maximum ||
      (changed.maxParticipants !== undefined &&
        changed.maxParticipants > maximum))
  )
    return new Response('Room capacity exceeds plan', { status: 403 });
  if (
    enablesNoteSharing(body as Parameters<typeof enablesNoteSharing>[0]) &&
    (!token.scopes.includes('meet:notes-sharing') ||
      !passesMeetAiOperatorControls(token.wsId, env))
  )
    return Response.json(
      {
        code: 'MEET_AI_WORKSPACE_NOT_ENABLED',
        error: 'Meet AI is temporarily unavailable',
      },
      { status: 403 }
    );
  const { eventMode: _, ...settings } = patch.data;
  return stampMeetJoinQr(
    settings,
    body as Parameters<typeof stampMeetJoinQr>[1],
    new Date().toISOString()
  );
}

/**
 * Browser sockets cannot enable sharing. The signed room-state PATCH can.
 * A presence board claim is verified here, where the realtime secret is, so
 * the room only ever sees a board key the Meet API issued to this sender.
 */
export function roomCommand(
  message: MeetRealtimeClientMessage,
  token: MeetRealtimeTokenPayload,
  env: MeetAiGateEnv
): MeetRoomCommand {
  const now = new Date();
  const claim =
    message.type === 'presence.update' ? message.activeBoardClaim : undefined;
  return {
    message,
    now: now.toISOString(),
    token,
    classFeatures: meetClassFeatures(env),
    ...(typeof claim === 'string'
      ? {
          boardClaim: () =>
            verifyBoardPresenceClaim(claim, realtimeSecret(env), {
              roomId: token.roomId,
              accountId: token.accountId,
              guest: token.guest === true,
              nowSeconds: Math.floor(now.getTime() / 1000),
            }),
        }
      : {}),
  };
}

function realtimeSecret(env: MeetAiGateEnv) {
  const secret =
    env && Object.hasOwn(env, 'MEET_REALTIME_TOKEN_SECRET')
      ? Reflect.get(env, 'MEET_REALTIME_TOKEN_SECRET')
      : undefined;
  return typeof secret === 'string' ? secret : undefined;
}
