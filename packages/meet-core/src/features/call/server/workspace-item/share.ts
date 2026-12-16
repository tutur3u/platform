import 'server-only';
import type { OfficeVisibility } from '@tuturuuu/internal-api/office';
import { z } from 'zod';
import { parseWorkspaceItemRef } from '../../lib/workspace-item';
import { resolveMeetOfficeAccess } from './access';
import * as iq from './item-queries';
import {
  isDocsHeld,
  workspaceItemRefusal,
  workspaceItemUnavailable,
} from './link';
import * as q from './queries';

const OFFICE_KIND = { sheets: 'sheet', slides: 'slides' } as const;

export const workspaceItemShareMutationSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('visibility'),
    instanceId: z.uuid(),
    // Meetings only switch between restricted and workspace visibility;
    // public links remain in the owning app so a call never accidentally
    // exposes a private file to the open internet.
    visibility: z.enum(['restricted', 'workspace']),
  }),
  z.strictObject({
    action: z.literal('grant'),
    instanceId: z.uuid(),
    userId: z.uuid(),
    role: z.enum(['viewer', 'editor']),
  }),
  z.strictObject({
    action: z.literal('revoke'),
    instanceId: z.uuid(),
    userId: z.uuid(),
  }),
]);

export type WorkspaceItemShareMutation = z.infer<
  typeof workspaceItemShareMutationSchema
>;

export interface WorkspaceItemSharingState {
  app: 'docs' | 'sheets' | 'slides';
  personal: boolean;
  canManage: boolean;
  visibility: OfficeVisibility | 'workspace_permission';
  members: iq.OfficeMemberDetail[];
  workspaceMembers: iq.WorkspaceShareMember[];
}

/**
 * Reads explicit sharing settings for a meeting's active Doc, Sheet or Slide
 * deck. Only callers who hold `canManage` on the owning item see the member
 * list; a meeting host who is merely a viewer or editor is refused.
 */
export async function readWorkspaceItemSharing(input: {
  actorId: string;
  meetingWsId: string;
  metadata: unknown;
}): Promise<WorkspaceItemSharingState> {
  const ref = parseWorkspaceItemRef(input.metadata);
  if (
    !ref ||
    ref.wsId !== input.meetingWsId ||
    (ref.app !== 'docs' && ref.app !== 'sheets' && ref.app !== 'slides')
  ) {
    throw workspaceItemRefusal();
  }
  if (isDocsHeld(ref)) throw workspaceItemUnavailable();

  const workspace = await q.readWorkspace(ref.wsId);
  if (
    !workspace ||
    (workspace.personal && workspace.creatorId !== input.actorId)
  ) {
    throw workspaceItemRefusal();
  }

  if (ref.app === 'docs') {
    if (!(await q.isWorkspaceMember(ref.wsId, input.actorId))) {
      throw workspaceItemRefusal();
    }
    if (
      !(await q.hasWorkspacePermission(
        ref.wsId,
        input.actorId,
        'manage_documents'
      ))
    ) {
      throw workspaceItemRefusal();
    }
    const doc = await iq.readDocumentDetail(ref.wsId, ref.itemId);
    if (!doc) throw workspaceItemRefusal();
    return {
      app: 'docs',
      personal: workspace.personal,
      canManage: false,
      visibility: 'workspace_permission',
      members: [],
      workspaceMembers: [],
    };
  }

  const kind = OFFICE_KIND[ref.app];
  if (!(await q.officeKindEnabled(ref.wsId, kind))) {
    throw workspaceItemUnavailable();
  }
  const member = await q.isWorkspaceMember(ref.wsId, input.actorId);
  const canManageDocuments =
    member &&
    (await q.hasWorkspacePermission(
      ref.wsId,
      input.actorId,
      'manage_documents'
    ));
  const item = await iq.readOfficeItemDetail(ref.wsId, kind, ref.itemId);
  if (!item) throw workspaceItemRefusal();
  const roles = await q.readOfficeRoles(input.actorId, [item.id]);
  const access = resolveMeetOfficeAccess(item, {
    userId: input.actorId,
    member,
    canManageDocuments,
    role: roles.get(item.id) ?? null,
  });
  if (!access.canManage) throw workspaceItemRefusal();

  if (workspace.personal) {
    return {
      app: ref.app,
      personal: true,
      canManage: false,
      visibility: item.visibility,
      members: [],
      workspaceMembers: [],
    };
  }

  const [members, workspaceMembers] = await Promise.all([
    iq.listOfficeItemMembers(item.id),
    iq.listWorkspaceMembersForSharing(ref.wsId),
  ]);
  return {
    app: ref.app,
    personal: false,
    canManage: true,
    visibility: item.visibility,
    members,
    workspaceMembers,
  };
}

/**
 * Applies an explicit sharing change to a Sheet or Slide deck. Never widens
 * access automatically, never grants access in a personal workspace, never
 * grants access to non-members of the meeting's workspace, and never flips a
 * file to `public` from a call.
 */
export async function updateWorkspaceItemSharing(input: {
  actorId: string;
  meetingWsId: string;
  metadata: unknown;
  mutation: WorkspaceItemShareMutation;
}): Promise<WorkspaceItemSharingState> {
  const ref = parseWorkspaceItemRef(input.metadata);
  if (
    !ref ||
    ref.wsId !== input.meetingWsId ||
    (ref.app !== 'sheets' && ref.app !== 'slides')
  ) {
    throw workspaceItemRefusal();
  }

  const workspace = await q.readWorkspace(ref.wsId);
  if (!workspace || workspace.personal) throw workspaceItemRefusal();

  const kind = OFFICE_KIND[ref.app];
  if (!(await q.officeKindEnabled(ref.wsId, kind))) {
    throw workspaceItemUnavailable();
  }
  const member = await q.isWorkspaceMember(ref.wsId, input.actorId);
  const canManageDocuments =
    member &&
    (await q.hasWorkspacePermission(
      ref.wsId,
      input.actorId,
      'manage_documents'
    ));
  const item = await iq.readOfficeItemDetail(ref.wsId, kind, ref.itemId);
  if (!item) throw workspaceItemRefusal();
  const roles = await q.readOfficeRoles(input.actorId, [item.id]);
  const access = resolveMeetOfficeAccess(item, {
    userId: input.actorId,
    member,
    canManageDocuments,
    role: roles.get(item.id) ?? null,
  });
  if (!access.canManage) throw workspaceItemRefusal();

  if (input.mutation.action === 'visibility') {
    await iq.updateOfficeItemVisibility(
      ref.wsId,
      item.id,
      input.actorId,
      input.mutation.visibility
    );
  } else if (input.mutation.action === 'grant') {
    if (
      input.mutation.userId === input.actorId ||
      input.mutation.userId === item.created_by
    ) {
      throw workspaceItemRefusal();
    }
    const targetRoles = await q.readOfficeRoles(input.mutation.userId, [
      item.id,
    ]);
    if (targetRoles.get(item.id) === 'admin') {
      throw workspaceItemRefusal();
    }
    if (!(await q.isWorkspaceMember(ref.wsId, input.mutation.userId))) {
      throw workspaceItemRefusal();
    }
    await iq.upsertOfficeItemMember(
      item.id,
      input.mutation.userId,
      input.mutation.role
    );
  } else {
    if (
      input.mutation.userId === input.actorId ||
      input.mutation.userId === item.created_by
    ) {
      throw workspaceItemRefusal();
    }
    const targetRoles = await q.readOfficeRoles(input.mutation.userId, [
      item.id,
    ]);
    if (targetRoles.get(item.id) === 'admin') {
      throw workspaceItemRefusal();
    }
    await iq.deleteOfficeItemMember(item.id, input.mutation.userId);
  }

  return readWorkspaceItemSharing({
    actorId: input.actorId,
    meetingWsId: input.meetingWsId,
    metadata: input.metadata,
  });
}
