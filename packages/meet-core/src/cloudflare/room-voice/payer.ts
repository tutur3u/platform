import { passesMeetAiOperatorControls } from '@tuturuuu/realtime/meet';
import {
  liveDatabase,
  LiveDatabaseError,
  type LiveEnvironment,
} from '../live/storage';
import { requireLiveWorkspaceKey } from '../live/workspace-key';
import type { RoomVoiceTicket } from './contracts';

type PayerChoice = {
  credit_source: string;
  payer_ws_id: string | null;
  authorized_by: string;
};

export async function requireRoomVoicePayer(
  env: LiveEnvironment,
  ticket: RoomVoiceTicket
) {
  const { payer } = ticket;
  if (!passesMeetAiOperatorControls(payer.workspaceId, env))
    throw new Error('Room voice payer is unavailable');
  if (payer.kind === 'workspace_key') {
    if (!ticket.keyRef || payer.workspaceId !== ticket.workspaceId)
      throw new Error('Room voice key is unavailable');
    return requireLiveWorkspaceKey(
      env,
      ticket.meetingId,
      payer.workspaceId,
      ticket.keyRef
    );
  }
  const [choice] = await liveDatabase<PayerChoice[]>(
    env,
    `meet_ai_room_settings?meeting_id=eq.${ticket.meetingId}&select=credit_source,payer_ws_id,authorized_by&limit=1`,
    { schema: 'private' }
  ).catch((error: unknown) => {
    if (
      error instanceof LiveDatabaseError &&
      error.status === 404 &&
      payer.kind === 'host_workspace'
    )
      return [];
    throw error;
  });
  if (payer.kind === 'host_workspace') {
    if (
      (!choice || choice.credit_source === payer.kind) &&
      payer.workspaceId === ticket.workspaceId
    )
      return;
    throw new Error('Room voice payer changed');
  }
  if (
    choice?.credit_source !== payer.kind ||
    choice.payer_ws_id !== payer.workspaceId ||
    choice.authorized_by !== payer.actorId
  )
    throw new Error('Room voice payer changed');
  const [workspace] = await liveDatabase<
    Array<{ creator_id: string; personal: boolean }>
  >(
    env,
    `workspaces?id=eq.${payer.workspaceId}&or=(deleted.is.null,deleted.eq.false)&select=creator_id,personal&limit=1`
  );
  if (
    workspace?.creator_id === payer.actorId &&
    (payer.kind === 'workspace' || workspace.personal)
  )
    return;
  if (!workspace || payer.kind === 'personal')
    throw new Error('Room voice payer is unavailable');
  const permissions = await Promise.all(
    ['admin', 'manage_workspace_billing'].map((permission) =>
      liveDatabase<boolean>(env, 'rpc/has_workspace_permission', {
        method: 'POST',
        body: {
          p_ws_id: payer.workspaceId,
          p_user_id: payer.actorId,
          p_permission: permission,
        },
      })
    )
  );
  if (permissions.some((value) => value !== true))
    throw new Error('Room voice payer is unavailable');
}
