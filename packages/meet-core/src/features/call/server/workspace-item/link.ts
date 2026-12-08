import 'server-only';
import { MeetCallAccessError } from '../../lib/call-access';
import { WORKSPACE_ITEM_DOCS_ENABLED } from '../../workspace-items/constants';
import {
  parseWorkspaceItemRef,
  WORKSPACE_ITEM_ACTIVITY_KIND,
  WORKSPACE_ITEM_ERROR_CODES,
  WORKSPACE_ITEM_STORED_TITLE,
  type WorkspaceItemRef,
} from '../../lib/workspace-item';
import type { MeetActivityInstance } from '../activity-instances';
import { type ResolvedWorkspaceItem, resolveWorkspaceItems } from './access';
import { presentInstancesForViewer } from './present';

/**
 * The one refusal for every share that cannot proceed: not a manager, the
 * item is missing, forbidden, in another workspace, or malformed. Same status
 * and body for all, so a refusal reveals nothing about the item.
 */
export const workspaceItemRefusal = () =>
  new MeetCallAccessError(
    403,
    'Workspace item unavailable',
    WORKSPACE_ITEM_ERROR_CODES.forbidden
  );

export const workspaceItemUnavailable = () =>
  new MeetCallAccessError(
    503,
    'Workspace items are not available yet',
    WORKSPACE_ITEM_ERROR_CODES.unavailable
  );

export interface LinkWorkspaceItemInput {
  actorId: string;
  meetingWsId: string;
  canManage: boolean;
  metadata: unknown;
  externalResourceId: string | null | undefined;
  /** Stores the instance (the upsert RPC in link_or_activate mode). */
  store: (input: {
    title: string;
    externalResourceId: string;
    metadata: WorkspaceItemRef;
  }) => Promise<{ instance: MeetActivityInstance; createdBy: string | null }>;
}

/**
 * Shares a workspace item into the meeting. The client's app, kind, ids and
 * title are never trusted: the reference is re-parsed against the allowlist,
 * must be in the meeting's workspace, and the actor must be able to open the
 * item under the owning app's rule before anything is stored.
 */
/**
 * The picker's link metadata: the stored reference, plus a calendar event's
 * `date`, which is accepted and dropped (never stored). Anything else extra is
 * refused.
 */
function parseLinkReference(metadata: unknown): WorkspaceItemRef | null {
  if (
    typeof metadata !== 'object' ||
    metadata === null ||
    Array.isArray(metadata) ||
    !Object.hasOwn(metadata, 'date')
  )
    return parseWorkspaceItemRef(metadata);
  const { date, ...rest } = metadata as Record<string, unknown>;
  if (typeof date !== 'string' || date.length > 64 || rest.itemKind !== 'event')
    return null;
  return parseWorkspaceItemRef(rest);
}

/**
 * The client's externalResourceId names the item as `<app>:<itemId>` (or the
 * bare item id); it must agree with the reference.
 */
function matchesReference(
  externalResourceId: string | null | undefined,
  ref: WorkspaceItemRef
) {
  if (externalResourceId == null) return true;
  const value = externalResourceId.toLowerCase();
  return value === ref.itemId || value === `${ref.app}:${ref.itemId}`;
}

/**
 * Docs is held (GH-1038) while WORKSPACE_ITEM_DOCS_ENABLED is false: any
 * request naming app 'docs' is unavailable, for every caller and item id,
 * before any other check.
 */
export function isDocsHeld(metadata: unknown) {
  return (
    !WORKSPACE_ITEM_DOCS_ENABLED &&
    typeof metadata === 'object' &&
    metadata !== null &&
    (metadata as { app?: unknown }).app === 'docs'
  );
}

export async function linkWorkspaceItem(
  input: LinkWorkspaceItemInput
): Promise<{ instance: MeetActivityInstance }> {
  if (isDocsHeld(input.metadata)) throw workspaceItemUnavailable();
  if (!input.canManage) throw workspaceItemRefusal();
  const ref = parseLinkReference(input.metadata);
  if (!ref || ref.wsId !== input.meetingWsId) throw workspaceItemRefusal();
  if (!matchesReference(input.externalResourceId, ref))
    throw workspaceItemRefusal();

  let resolved: ResolvedWorkspaceItem | null;
  try {
    [resolved = null] = await resolveWorkspaceItems(input.actorId, [ref]);
  } catch {
    throw workspaceItemUnavailable();
  }
  if (!resolved) throw workspaceItemRefusal();

  let stored: Awaited<ReturnType<LinkWorkspaceItemInput['store']>>;
  try {
    stored = await input.store({
      title: WORKSPACE_ITEM_STORED_TITLE,
      externalResourceId: ref.itemId,
      metadata: {
        app: ref.app,
        itemKind: ref.itemKind,
        wsId: ref.wsId,
        itemId: ref.itemId,
      },
    });
  } catch (error) {
    // 22023 (400): the database does not know the kind yet.
    if (error instanceof MeetCallAccessError && error.status === 400)
      throw workspaceItemUnavailable();
    throw error;
  }
  if (stored.instance.activityKind !== WORKSPACE_ITEM_ACTIVITY_KIND)
    throw workspaceItemUnavailable();

  const [instance] = await presentInstancesForViewer(input.actorId, [stored], {
    known: new Map([[stored.instance.id, resolved]]),
  });
  return { instance: instance as MeetActivityInstance };
}
