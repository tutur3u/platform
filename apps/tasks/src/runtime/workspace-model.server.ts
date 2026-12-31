import '@tanstack/react-start/server-only';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { getPendingWorkspaceInvitation } from '@tuturuuu/satellite/workspace-invitation';
import {
  getSidebarBehaviorUpdatedAt,
  getSidebarCollapsedState,
  parseSidebarBehavior,
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { cookies, headers } from '@tuturuuu/start-bridge/next/headers';
import { notFound, redirect } from '@tuturuuu/start-bridge/next/navigation';
import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context/reader';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { getRequestWorkspace } from '@tuturuuu/utils/request-workspace';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import {
  readWithinBoardBudget,
  withBoardReadBudget,
} from '../lib/tasks/board-read-budget';
import { isNavigationShellEnabled } from '../lib/navigation-shell/access';
import { minimalShellProfile, readShellProfile } from './shell-profile.server';
import { readWorkspaceUserConfigs } from './user-config-values.server';

/** A permission read that did not settle before the deadline. */
const STALLED: unique symbol = Symbol('stalled');
type WorkspacePermissions = Awaited<ReturnType<typeof getPermissions>>;

/**
 * The `[wsId]` layout's guards as data: an app session, then membership or a
 * pending invitation, then the sidebar state the shell renders with.
 *
 * Every read runs on the request's board-read deadline. Session and admission
 * fail closed: a stalled guard rejects to the route's error state and never
 * admits. Optional shell data does not hold an admitted actor: the profile
 * falls back to the verified actor's minimal profile and stalled permissions
 * omit the permission-gated controls.
 */
export function workspaceModel(id: string) {
  const requestSignal = maybeBridgeRequest()?.request.signal;
  return withBoardReadBudget(
    (signal) => readWorkspaceModel(id, signal),
    requestSignal
  );
}

async function readWorkspaceModel(id: string, signal: AbortSignal) {
  const user = await readWithinBoardBudget(signal, () =>
    getSatelliteAppSessionUser('tasks')
  );
  if (!user?.id) redirect('/login');
  // The profile read does not depend on the workspace guards, so it overlaps
  // them instead of running after them. A guard that redirects leaves it
  // settled and unused.
  const profilePromise = readWithinBoardBudget(signal, () =>
    readShellProfile(user, signal)
  ).catch(() => minimalShellProfile(user));
  // Optional preferences never hold the page: they are reported only if they
  // have settled when the required reads finish, and load in the browser
  // otherwise.
  const preferences: { values: Record<string, string | null> } = { values: {} };
  void readWorkspaceUserConfigs(user.id, signal).then(
    (values) => {
      preferences.values = values;
    },
    () => {}
  );
  // Permissions resolve the route id and authorize the actor on their own, so
  // they overlap the workspace guard too and are read only once it passes.
  const readPermissions = (
    wsId: string
  ): Promise<WorkspacePermissions | typeof STALLED> =>
    readWithinBoardBudget(signal, () => getPermissions({ user, wsId })).catch(
      (error: unknown) => {
        if (signal.aborted) return STALLED;
        throw error;
      }
    );
  const permissionsPromise = readPermissions(id);
  permissionsPromise.catch(() => {});
  const workspace = await readWithinBoardBudget(signal, () =>
    getRequestWorkspace(id, { useAdmin: true, user })
  );
  if (!workspace?.joined) {
    const requestHeaders = await headers();
    const invitation = await readWithinBoardBudget(signal, () =>
      getPendingWorkspaceInvitation(id, requestHeaders)
    );
    if (invitation) return { kind: 'invitation' as const, invitation };
  }
  if (!workspace) notFound();
  if (!workspace.joined) redirect('/');
  const cookieStore = await cookies();
  const behavior = parseSidebarBehavior(cookieStore);
  // The optional shell flag never holds the page: its decision is reported
  // only if it has settled when the required reads finish, and is null
  // (unsettled) otherwise. A failed evaluation settles as off.
  // A holder, not a local: the callbacks assign it after this function's
  // control flow, so a local would be typed as its initial null.
  const shellDecision: { value: boolean | null } = { value: null };
  void isNavigationShellEnabled({ user, workspaceId: workspace.id }).then(
    (enabled) => {
      shellDecision.value = enabled;
    },
    () => {
      shellDecision.value = false;
    }
  );
  const [routePermissions, profile] = await Promise.all([
    permissionsPromise,
    profilePromise,
  ]);
  // A route id the permission resolver does not know falls back to the
  // workspace id the guard resolved.
  const permissions =
    routePermissions === STALLED
      ? null
      : routePermissions?.wsId === workspace.id
        ? routePermissions
        : id === workspace.id && !routePermissions
          ? null
          : await readPermissions(workspace.id);
  return {
    kind: 'workspace' as const,
    workspace,
    slug: toWorkspaceSlug(workspace.id, { personal: !!workspace.personal }),
    user,
    profile,
    behavior,
    behaviorUpdatedAt: getSidebarBehaviorUpdatedAt(cookieStore),
    defaultCollapsed: getSidebarCollapsedState(cookieStore, behavior),
    canManageCycles:
      permissions !== STALLED &&
      !!permissions?.containsPermission('manage_projects'),
    navigationShell: shellDecision.value,
    preferences: preferences.values,
  };
}

export type TasksWorkspaceModel = Extract<
  Awaited<ReturnType<typeof workspaceModel>>,
  { kind: 'workspace' }
>;
