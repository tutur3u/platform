import 'server-only';
import {
  resolveOfficeAccess,
  type WikiSpaceRole,
  type WikiSpaceVisibility,
} from '@tuturuuu/wiki-core/source';
import type {
  WorkspaceItemApp,
  WorkspaceItemRef,
} from '../../lib/workspace-item';
import * as q from './queries';

/**
 * Whether one user may open shared workspace items, decided with each owning
 * app's own read rule (no Meet-specific grant):
 *
 *   docs      active MEMBER + manage_documents (workspace-wide, no item ACL)
 *   sheets    ENABLE_SHEETS + office resolveOfficeAccess(...).canRead
 *   slides    ENABLE_SLIDES + office resolveOfficeAccess(...).canRead
 *   tasks     canReadWorkspaceTasks + the task's board is in the workspace
 *   calendar  active MEMBER, then has_workspace_permission manage_calendar
 *
 * A personal workspace admits only its creator, whatever the app. The answer
 * per ref is `null` (cannot open, missing, wrong workspace: all the same) or
 * the item's current title (`null` title: openable but the title cannot be
 * shown, such as an encrypted calendar event). Nothing is cached: every call
 * reads the current state, so a lost permission or deleted item shows on the
 * next read.
 */
export interface ResolvedWorkspaceItem {
  title: string | null;
  personal: boolean;
  /** False when the owning standalone app would 404 for this workspace. */
  externalHrefEnabled?: boolean;
}

type Resolution = ResolvedWorkspaceItem | null;

/** Items resolved per call; refs beyond the cap resolve to null (generic). */
export const WORKSPACE_ITEM_RESOLVE_CAP = 10;

const OFFICE_KIND = { sheets: 'sheet', slides: 'slides' } as const;

/**
 * Office access for one item as a meeting sees it. A restricted ("Only me")
 * item is read by its invited members and its creator; holding
 * `manage_documents` does not open it here, so sharing it into a call never
 * widens who can see it. Other visibilities follow `resolveOfficeAccess`.
 */
export function resolveMeetOfficeAccess(
  item: {
    visibility: WikiSpaceVisibility;
    created_by?: string | null;
  },
  viewer: {
    userId: string;
    member: boolean;
    canManageDocuments: boolean;
    role: WikiSpaceRole | null;
  }
) {
  const restricted = item.visibility === 'restricted';
  const creator =
    restricted &&
    viewer.member &&
    item.created_by != null &&
    item.created_by === viewer.userId;
  return resolveOfficeAccess(item.visibility, {
    authenticated: true,
    workspaceMember: viewer.member,
    canManageDocuments: viewer.canManageDocuments && !restricted,
    spaceRole: viewer.role ?? (creator ? 'admin' : null),
    viaShareToken: false,
  });
}

async function resolveGroup(
  userId: string,
  wsId: string,
  app: WorkspaceItemApp,
  refs: WorkspaceItemRef[]
): Promise<{
  titles: Map<string, string | null>;
  externalHrefEnabled?: boolean;
}> {
  const titles = new Map<string, string | null>();
  const ids = [...new Set(refs.map((ref) => ref.itemId))];

  if (app === 'docs') {
    if (!(await q.isWorkspaceMember(wsId, userId))) return { titles };
    if (!(await q.hasWorkspacePermission(wsId, userId, 'manage_documents')))
      return { titles };
    for (const row of await q.readDocuments(wsId, ids))
      titles.set(row.id, row.title);
    return { titles };
  }

  if (app === 'sheets' || app === 'slides') {
    const kind = OFFICE_KIND[app];
    if (!(await q.officeKindEnabled(wsId, kind))) return { titles };
    const standaloneEnabled = await q.standaloneOfficeKindEnabled(wsId, kind);
    const member = await q.isWorkspaceMember(wsId, userId);
    const canManageDocuments =
      member &&
      (await q.hasWorkspacePermission(wsId, userId, 'manage_documents'));
    const items = await q.readOfficeItems(wsId, kind, ids);
    const roles = await q.readOfficeRoles(
      userId,
      items.map((item) => item.id)
    );
    for (const item of items) {
      const access = resolveMeetOfficeAccess(item, {
        userId,
        member,
        canManageDocuments,
        role: roles.get(item.id) ?? null,
      });
      if (access.canRead) titles.set(item.id, item.title ?? '');
    }
    return {
      titles,
      ...(standaloneEnabled ? {} : { externalHrefEnabled: false }),
    };
  }

  if (app === 'tasks') {
    if (!(await q.canReadTasks(wsId, userId))) return { titles };
    for (const row of await q.readTasks(wsId, ids))
      titles.set(row.id, row.title);
    return { titles };
  }

  // calendar: membership first, then the manage_calendar permission.
  if (!(await q.isWorkspaceMember(wsId, userId))) return { titles };
  if (!(await q.hasWorkspacePermission(wsId, userId, 'manage_calendar')))
    return { titles };
  const eventIds = refs
    .filter((ref) => ref.itemKind === 'event')
    .map((ref) => ref.itemId);
  if (refs.some((ref) => ref.itemKind === 'agenda')) titles.set(wsId, '');
  if (eventIds.length > 0)
    for (const row of await q.readCalendarEvents(wsId, eventIds))
      titles.set(row.id, row.title);
  return { titles };
}

/**
 * Resolves refs for one user. Groups refs by workspace and app so each
 * permission check and read runs once per group.
 */
export async function resolveWorkspaceItems(
  userId: string,
  refs: readonly WorkspaceItemRef[]
): Promise<Resolution[]> {
  const results: Resolution[] = refs.map(() => null);
  const considered = refs.slice(0, WORKSPACE_ITEM_RESOLVE_CAP);
  const groups = new Map<string, WorkspaceItemRef[]>();
  for (const ref of considered) {
    const key = `${ref.wsId}:${ref.app}`;
    groups.set(key, [...(groups.get(key) ?? []), ref]);
  }
  const workspaces = new Map<
    string,
    Awaited<ReturnType<typeof q.readWorkspace>>
  >();
  const resolvedGroups = new Map<
    string,
    { titles: Map<string, string | null>; externalHrefEnabled?: boolean }
  >();
  for (const [key, group] of groups) {
    const { wsId, app } = group[0] as WorkspaceItemRef;
    if (!workspaces.has(wsId))
      workspaces.set(wsId, await q.readWorkspace(wsId));
    const workspace = workspaces.get(wsId);
    if (!workspace) continue;
    if (workspace.personal && workspace.creatorId !== userId) continue;
    resolvedGroups.set(key, await resolveGroup(userId, wsId, app, group));
  }
  considered.forEach((ref, index) => {
    const group = resolvedGroups.get(`${ref.wsId}:${ref.app}`);
    if (!group?.titles.has(ref.itemId)) return;
    const title = group.titles.get(ref.itemId) ?? null;
    results[index] = {
      title: title === null ? null : title.trim().slice(0, 120),
      personal: workspaces.get(ref.wsId)?.personal === true,
      ...(group.externalHrefEnabled === false
        ? { externalHrefEnabled: false }
        : {}),
    };
  });
  return results;
}
