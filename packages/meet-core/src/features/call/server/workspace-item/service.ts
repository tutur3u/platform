import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  AccountServiceError,
  accountPrivateRpc,
} from '@tuturuuu/utils/account-benefits-server';
import { MeetCallAccessError } from '../../lib/call-access';
import { WORKSPACE_ITEM_ACTIVITY_KIND } from '../../lib/workspace-item';
import {
  mapActivityInstance,
  type MeetActivityInstanceRow,
} from '../activity-instances';
import { callRoomService, type MeetCallRouteAccess } from '../room-service';
import {
  readWorkspaceItemContent,
  saveWorkspaceItemContent,
  type WorkspaceItemSaveInput,
} from './content';
import { createWorkspaceItem, type WorkspaceItemCreateInput } from './create';
import { isDocsHeld, workspaceItemRefusal } from './link';
import {
  readWorkspaceItemSharing,
  updateWorkspaceItemSharing,
  type WorkspaceItemShareMutation,
} from './share';

type Access = MeetCallRouteAccess;

const isGuest = (access: Access) => 'guest' in access && access.guest === true;

async function canManageActivity(access: Access) {
  if (isGuest(access) || !access.canReadWorkspace) return false;
  if (access.isHost) return true;
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db.rpc('has_workspace_permission', {
    p_permission: 'admin',
    p_user_id: access.user.id,
    p_ws_id: access.meeting.ws_id,
  });
  if (error) throw new MeetCallAccessError(503, 'Permission unavailable');
  return data === true;
}

async function rpc<T>(name: string, args: Record<string, unknown>) {
  try {
    return await accountPrivateRpc<T>(name, args);
  } catch (error) {
    if (error instanceof AccountServiceError) {
      throw new MeetCallAccessError(
        error.status,
        'Activity instance action failed'
      );
    }
    throw error;
  }
}

async function loadMeetingWorkspaceItemInstance(
  actorId: string,
  meetingId: string,
  instanceId?: string | null
) {
  const rows =
    (await rpc<MeetActivityInstanceRow[] | null>(
      'list_meet_activity_instances',
      {
        p_actor_id: actorId,
        p_meeting_id: meetingId,
        p_activity_kind: WORKSPACE_ITEM_ACTIVITY_KIND,
      }
    )) ?? [];
  const target = instanceId
    ? rows.find((row) => row.id === instanceId)
    : (rows.find((row) => row.is_active) ?? rows[0]);
  if (!target || target.activity_kind !== WORKSPACE_ITEM_ACTIVITY_KIND) {
    throw workspaceItemRefusal();
  }
  return target;
}

export async function createMeetingWorkspaceItem(
  access: Access,
  input: WorkspaceItemCreateInput
) {
  if (isDocsHeld(input)) {
    return createWorkspaceItem({
      actorId: '',
      meetingWsId: access.meeting.ws_id,
      canManage: false,
      input,
      store: async () => {
        throw workspaceItemRefusal();
      },
      activate: async () => {
        throw workspaceItemRefusal();
      },
    });
  }
  if (isGuest(access) || !access.canReadWorkspace) throw workspaceItemRefusal();
  await callRoomService(access, { action: 'programming.read' });
  const actorId = access.user.id;
  const meetingId = access.meeting.id;

  return createWorkspaceItem({
    actorId,
    meetingWsId: access.meeting.ws_id,
    canManage: await canManageActivity(access),
    input,
    store: async (item) => {
      const row = await rpc<MeetActivityInstanceRow>(
        'upsert_meet_activity_instance',
        {
          p_actor_id: actorId,
          p_meeting_id: meetingId,
          p_activity_kind: WORKSPACE_ITEM_ACTIVITY_KIND,
          p_title: item.title,
          p_external_resource_id: item.externalResourceId,
          p_metadata: item.metadata,
          p_mode: 'link_or_activate',
        }
      );
      return { instance: mapActivityInstance(row), createdBy: row.created_by };
    },
    activate: async (instanceId) => {
      const row = await rpc<MeetActivityInstanceRow>(
        'activate_meet_activity_instance',
        {
          p_actor_id: actorId,
          p_meeting_id: meetingId,
          p_instance_id: instanceId,
        }
      );
      return { instance: mapActivityInstance(row), createdBy: row.created_by };
    },
  });
}

export async function getMeetingWorkspaceItemContent(
  access: Access,
  instanceId?: string | null
) {
  if (isGuest(access) || !access.canReadWorkspace) throw workspaceItemRefusal();
  await callRoomService(access, { action: 'programming.read' });
  const target = await loadMeetingWorkspaceItemInstance(
    access.user.id,
    access.meeting.id,
    instanceId
  );
  return readWorkspaceItemContent({
    viewerId: access.user.id,
    meetingWsId: access.meeting.ws_id,
    instanceId: target.id,
    metadata: target.metadata,
  });
}

export async function putMeetingWorkspaceItemContent(
  access: Access,
  save: WorkspaceItemSaveInput
) {
  if (isGuest(access) || !access.canReadWorkspace) throw workspaceItemRefusal();
  await callRoomService(access, { action: 'programming.read' });
  const target = await loadMeetingWorkspaceItemInstance(
    access.user.id,
    access.meeting.id,
    save.instanceId
  );
  return saveWorkspaceItemContent({
    actorId: access.user.id,
    meetingWsId: access.meeting.ws_id,
    metadata: target.metadata,
    save,
  });
}

export async function getMeetingWorkspaceItemSharing(
  access: Access,
  instanceId?: string | null
) {
  if (isGuest(access) || !access.canReadWorkspace) throw workspaceItemRefusal();
  await callRoomService(access, { action: 'programming.read' });
  const target = await loadMeetingWorkspaceItemInstance(
    access.user.id,
    access.meeting.id,
    instanceId
  );
  return readWorkspaceItemSharing({
    actorId: access.user.id,
    meetingWsId: access.meeting.ws_id,
    metadata: target.metadata,
  });
}

export async function postMeetingWorkspaceItemSharing(
  access: Access,
  mutation: WorkspaceItemShareMutation
) {
  if (isGuest(access) || !access.canReadWorkspace) throw workspaceItemRefusal();
  await callRoomService(access, { action: 'programming.read' });
  const target = await loadMeetingWorkspaceItemInstance(
    access.user.id,
    access.meeting.id,
    mutation.instanceId
  );
  return updateWorkspaceItemSharing({
    actorId: access.user.id,
    meetingWsId: access.meeting.ws_id,
    metadata: target.metadata,
    mutation,
  });
}
