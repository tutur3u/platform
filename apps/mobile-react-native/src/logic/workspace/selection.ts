// Mirrors apps/mobile/lib/features/workspace/cubit/workspace_cubit.dart, data/workspace_recents_store.dart, and workspace_picker_order.dart

import { getVisibleWorkspaces, type Workspace } from './types';

export const WORKSPACE_RECENTS_LIMIT = 12;
export const WORKSPACE_PICKER_FILTER_THRESHOLD = 8;

export interface ResolveStartupWorkspaceInput {
  readonly workspaces: readonly Workspace[];
  readonly hiddenWorkspaceIds?: readonly string[];
  readonly explicitSelectionId?: string | null;
  readonly savedSelectedId?: string | null;
  readonly preferredWorkspaceId?: string | null;
  readonly serverDefaultId?: string | null;
  readonly localDefaultId?: string | null;
  readonly hasAuthenticatedActor?: boolean;
  readonly visibilityResolved?: boolean;
}

export interface StartupWorkspaceResolution {
  readonly currentWorkspace: Workspace | null;
  readonly defaultWorkspace: Workspace | null;
  readonly visibleWorkspaces: readonly Workspace[];
}

export interface ApplyHiddenWorkspacesInput {
  readonly workspaces: readonly Workspace[];
  readonly nextHiddenIds: readonly string[];
  readonly currentWorkspace: Workspace | null;
  readonly defaultWorkspace: Workspace | null;
  readonly explicitSelectionId?: string | null;
  readonly preferredWorkspaceId?: string | null;
  readonly isLoaded: boolean;
  readonly wasVisibilityResolved: boolean;
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function findById(
  workspaces: readonly Workspace[],
  id: string | null | undefined
): Workspace | null {
  if (id === null || id === undefined) return null;
  return workspaces.find((workspace) => workspace.id === id) ?? null;
}

export function resolveStartupWorkspace(
  input: ResolveStartupWorkspaceInput
): StartupWorkspaceResolution {
  const active = input.workspaces.filter((workspace) => !workspace.deleted);
  const visible = getVisibleWorkspaces(
    input.workspaces,
    input.hiddenWorkspaceIds ?? []
  );

  let defaultWorkspace: Workspace | null =
    findById(active, input.serverDefaultId) ??
    findById(active, input.localDefaultId) ??
    active.find((workspace) => workspace.personal) ??
    null;

  // Priority: explicit -> saved -> preferred -> default -> personal -> sole visible.
  let current: Workspace | null =
    findById(input.workspaces, input.explicitSelectionId) ??
    findById(visible, input.savedSelectedId) ??
    findById(visible, input.preferredWorkspaceId) ??
    findById(visible, defaultWorkspace?.id) ??
    visible.find((workspace) => workspace.personal) ??
    (visible.length === 1 ? (visible[0] ?? null) : null);

  if (defaultWorkspace === null) {
    defaultWorkspace = current;
  }

  const hasActor = input.hasAuthenticatedActor ?? false;
  const visibilityResolved = input.visibilityResolved ?? true;
  if (
    hasActor &&
    !visibilityResolved &&
    (input.explicitSelectionId === null ||
      input.explicitSelectionId === undefined)
  ) {
    current = null;
  }

  return {
    currentWorkspace: current,
    defaultWorkspace,
    visibleWorkspaces: visible,
  };
}

export function resolveCurrentWorkspaceAfterVisibilityChange(
  input: ApplyHiddenWorkspacesInput
): Workspace | null {
  const hiddenSet = new Set(input.nextHiddenIds);
  const visible = getVisibleWorkspaces(input.workspaces, input.nextHiddenIds);
  let current = input.currentWorkspace;

  if (current === null && input.isLoaded && !input.wasVisibilityResolved) {
    current =
      findById(visible, input.preferredWorkspaceId) ??
      findById(visible, input.defaultWorkspace?.id) ??
      visible.find((workspace) => workspace.personal) ??
      (visible.length === 1 ? (visible[0] ?? null) : null);
  }

  if (
    current !== null &&
    hiddenSet.has(current.id) &&
    current.id !== input.explicitSelectionId
  ) {
    const fallbackSorted = [...visible].sort((a, b) =>
      compareCodeUnits(a.id, b.id)
    );
    current =
      findById(visible, input.preferredWorkspaceId) ??
      findById(visible, input.defaultWorkspace?.id) ??
      visible.find((workspace) => workspace.personal) ??
      fallbackSorted[0] ??
      null;
  }

  return current;
}

export function pushWorkspaceRecent(
  ids: readonly string[],
  workspaceId: string
): string[] {
  const next: string[] = [workspaceId];
  for (const id of ids) {
    if (id === workspaceId) continue;
    if (next.length >= WORKSPACE_RECENTS_LIMIT) break;
    next.push(id);
  }
  return next;
}

export function mergeLoadedWorkspaceRecents(
  stored: readonly string[],
  inMemoryRecents: readonly string[]
): string[] {
  let merged = [...stored];
  for (let i = inMemoryRecents.length - 1; i >= 0; i -= 1) {
    const id = inMemoryRecents[i];
    if (id !== undefined) {
      merged = pushWorkspaceRecent(merged, id);
    }
  }
  return merged;
}

export function workspaceRecentsStorageKey(actorId: string): string {
  return `workspace-recent-ids-v1:${actorId}`;
}

export function shouldShowWorkspacePickerSearch(
  choiceCount: number,
  searchable = false
): boolean {
  return searchable || choiceCount > WORKSPACE_PICKER_FILTER_THRESHOLD;
}

export function orderPickerWorkspaces(
  workspaces: readonly Workspace[],
  options?: {
    readonly selectedId?: string | null;
    readonly recentIds?: readonly string[];
  }
): Workspace[] {
  const selectedId = options?.selectedId ?? null;
  const recentIds = options?.recentIds ?? [];

  const rank = new Map<string, number>();
  for (let i = 0; i < recentIds.length; i += 1) {
    const id = recentIds[i];
    if (id !== undefined && !rank.has(id)) {
      rank.set(id, i);
    }
  }

  const position = new Map<string, number>();
  for (let i = 0; i < workspaces.length; i += 1) {
    const workspace = workspaces[i];
    if (workspace !== undefined && !position.has(workspace.id)) {
      position.set(workspace.id, i);
    }
  }

  const keyOf = (workspace: Workspace): number => {
    if (workspace.id === selectedId) return -1;
    const recentRank = rank.get(workspace.id);
    if (recentRank !== undefined) return recentRank;
    return recentIds.length + (position.get(workspace.id) ?? 0);
  };

  return [...workspaces].sort((a, b) => keyOf(a) - keyOf(b));
}
