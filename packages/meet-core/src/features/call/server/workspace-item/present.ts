import 'server-only';
import {
  getAppProductionBaseUrl,
  isAppMounted,
  parseActiveAppMounts,
} from '@tuturuuu/utils/app-mounts';
import {
  parseWorkspaceItemRef,
  WORKSPACE_ITEM_ACTIVITY_KIND,
  WORKSPACE_ITEM_STORED_TITLE,
  type WorkspaceItemCard,
  type WorkspaceItemRef,
} from '../../lib/workspace-item';
import {
  buildWorkspaceItemHref,
  type WorkspaceItemOrigins,
} from '../../lib/workspace-item-routes';
import type { MeetActivityInstance } from '../activity-instances';
import { type ResolvedWorkspaceItem, resolveWorkspaceItems } from './access';

/**
 * Who gets a full card:
 * - `per-viewer`: every viewer who can open the item (checked per read).
 * - `sharer-only`: the fallback. Only the sharer is checked; everyone else
 *   gets the generic card.
 */
export type WorkspaceItemViewerMode = 'per-viewer' | 'sharer-only';
export const WORKSPACE_ITEM_VIEWER_MODE: WorkspaceItemViewerMode = 'per-viewer';

/**
 * Origins for card links. The app constants load on first use: they pull in
 * the locale routing modules, which modules that only import the activity
 * instances server never need.
 */
export async function workspaceItemOrigins(): Promise<WorkspaceItemOrigins> {
  const common = await import('../../../../constants/common');
  const activeMounts = parseActiveAppMounts();
  const docsFallback =
    'DOCS_URL' in common && common.DOCS_URL
      ? common.DOCS_URL
      : `${common.TTR_URL}/docs`;
  const sheetsFallback =
    'SHEETS_URL' in common && common.SHEETS_URL
      ? common.SHEETS_URL
      : `${common.TTR_URL}/sheets`;
  const slidesFallback =
    'SLIDES_URL' in common && common.SLIDES_URL
      ? common.SLIDES_URL
      : `${common.TTR_URL}/slides`;
  return {
    web: common.TTR_URL,
    ...(isAppMounted('docs-app', activeMounts)
      ? {
          docs: getAppProductionBaseUrl('docs-app', docsFallback, activeMounts),
        }
      : {}),
    ...(isAppMounted('sheets', activeMounts)
      ? {
          sheets: getAppProductionBaseUrl(
            'sheets',
            sheetsFallback,
            activeMounts
          ),
        }
      : {}),
    ...(isAppMounted('slides', activeMounts)
      ? {
          slides: getAppProductionBaseUrl(
            'slides',
            slidesFallback,
            activeMounts
          ),
        }
      : {}),
    tasks: getAppProductionBaseUrl('tasks', common.TASKS_URL, activeMounts),
    calendar: common.CALENDAR_URL,
  };
}

export interface PresentableInstance {
  instance: MeetActivityInstance;
  createdBy: string | null;
}

const GENERIC: WorkspaceItemCard = { access: 'generic' };

export function cardFor(
  ref: WorkspaceItemRef | null,
  resolved: ResolvedWorkspaceItem | null,
  origins: WorkspaceItemOrigins
): WorkspaceItemCard {
  if (!ref || !resolved || resolved.title === null) return GENERIC;
  if (resolved.externalHrefEnabled === false) {
    return {
      access: 'full',
      app: ref.app,
      itemKind: ref.itemKind,
      title: resolved.title,
      href: '',
    };
  }
  const href = buildWorkspaceItemHref(
    { ...ref, personal: resolved.personal },
    origins
  );
  if (!href) return GENERIC;
  return {
    access: 'full',
    app: ref.app,
    itemKind: ref.itemKind,
    title: resolved.title,
    href,
  };
}

/**
 * The only shape a `workspace-item` instance leaves the server in: the stored
 * title, reference and resource id are replaced for every viewer, and `card`
 * carries what this viewer may see.
 */
export function redactWorkspaceItem(
  instance: MeetActivityInstance,
  card: WorkspaceItemCard
): MeetActivityInstance {
  return {
    ...instance,
    title: WORKSPACE_ITEM_STORED_TITLE,
    externalResourceId: null,
    metadata: {},
    card,
  };
}

/**
 * Resolves `workspace-item` cards for one viewer; other kinds pass through
 * unchanged. The active instance is resolved first so the per-request cap
 * never drops it.
 */
export async function presentInstancesForViewer(
  viewerId: string,
  items: readonly PresentableInstance[],
  options: {
    mode?: WorkspaceItemViewerMode;
    origins?: WorkspaceItemOrigins;
    /** Already-resolved item for an instance id (the actor's own link). */
    known?: ReadonlyMap<string, ResolvedWorkspaceItem>;
  } = {}
): Promise<MeetActivityInstance[]> {
  const mode = options.mode ?? WORKSPACE_ITEM_VIEWER_MODE;
  const shared = items
    .map((item, index) => ({ ...item, index }))
    .filter(
      (item) => item.instance.activityKind === WORKSPACE_ITEM_ACTIVITY_KIND
    );
  if (shared.length === 0) return items.map((item) => item.instance);

  const origins = options.origins ?? (await workspaceItemOrigins());
  const pending = shared
    .map((item) => ({
      ...item,
      ref: parseWorkspaceItemRef(item.instance.metadata),
    }))
    .sort(
      (left, right) =>
        Number(right.instance.isActive) - Number(left.instance.isActive)
    );
  const toResolve = pending.filter(
    (item) =>
      item.ref !== null &&
      !options.known?.has(item.instance.id) &&
      (mode === 'per-viewer' || item.createdBy === viewerId)
  );
  // A failed lookup shows generic cards (never a title, never a 500 list).
  const resolved = await resolveWorkspaceItems(
    viewerId,
    toResolve.map((item) => item.ref as WorkspaceItemRef)
  ).catch(() => toResolve.map(() => null));
  const byInstance = new Map<string, ResolvedWorkspaceItem | null>(
    toResolve.map((item, index) => [item.instance.id, resolved[index] ?? null])
  );

  const output = items.map((item) => item.instance);
  for (const item of pending) {
    const resolution =
      options.known?.get(item.instance.id) ??
      byInstance.get(item.instance.id) ??
      null;
    output[item.index] = redactWorkspaceItem(
      item.instance,
      cardFor(item.ref, resolution, origins)
    );
  }
  return output;
}
