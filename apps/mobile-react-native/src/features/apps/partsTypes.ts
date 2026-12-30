import type { Locale } from '../../l10n';
import type { IconName, ScreenStatus, SorbetHueName } from '../../ui';
import { matchesSearchQuery } from '../../ui';

export type AppCategoryId =
  | 'work'
  | 'communication'
  | 'learning'
  | 'money'
  | 'tools';

export const APP_CATEGORY_ORDER: readonly AppCategoryId[] = [
  'work',
  'communication',
  'learning',
  'money',
  'tools',
];

export const PREFERRED_APP_ORDER: readonly string[] = [
  'tasks',
  'calendar',
  'drive',
  'documents',
  'slides',
  'sheets',
  'timer',
  'crm',
  'cms',
  'finance',
  'inventory',
  'mail',
  'chat',
  'meet',
  'education',
  'habits',
];

export interface PickerAppItem {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly category: AppCategoryId;
  readonly icon: IconName;
  readonly tone?: SorbetHueName;
  readonly pinned?: boolean;
  readonly recent?: boolean;
  readonly hidden?: boolean;
  /** False when the current account/workspace may not use this app. */
  readonly allowed?: boolean;
  /** False when the workspace disabled this module. */
  readonly workspaceEnabled?: boolean;
}

export interface AppLauncherPinsProps {
  title: string;
  apps: readonly PickerAppItem[];
  allowedAppIds?: readonly string[];
  hiddenAppIds?: readonly string[];
  locale?: Locale;
  canManage?: boolean;
  containerWidth?: number;
  fontScale?: number;
  onSelectApp: (app: PickerAppItem) => void;
  onManage?: () => void;
}

export interface AppsPickerDialogProps {
  /** Account + workspace key; changing it clears search and resets state. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  apps: readonly PickerAppItem[];
  /** Optional allowlist of app IDs the person is allowed to use in this scope. */
  allowedAppIds?: readonly string[];
  pinnedAppIds?: readonly string[];
  recentAppIds?: readonly string[];
  appOrder?: readonly string[];
  hiddenAppIds?: readonly string[];
  /** Blocks launching when an unsaved draft route is active. */
  hasBlockingDraft?: boolean;
  canManagePins?: boolean;
  onOpenApp: (app: PickerAppItem) => void;
  onManagePins?: () => void;
  onRetry?: () => void;
  onClose: () => void;
}

export interface AppsOrderEditorSheetProps {
  /** Account + workspace key; changing it closes dialogs, resets unsaved order, and ignores late saves. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorDescription?: string;
  locale?: Locale;
  apps: readonly PickerAppItem[];
  /** Optional allowlist of app IDs the person is allowed to use in this scope. */
  allowedAppIds?: readonly string[];
  pinnedAppIds: readonly string[];
  appOrder: readonly string[];
  hiddenAppIds: readonly string[];
  canManage?: boolean;
  /**
   * Persists the ordered pinned app IDs (`SettingsRepository.setPinnedApps`).
   * Returning `false` or rejecting reverts back to the saved order.
   */
  onSavePinnedOrder?: (
    nextPinnedIds: readonly string[]
  ) => boolean | void | Promise<boolean | void>;
  /**
   * Persists the ordered visible app IDs (`SettingsRepository.setAppOrder`).
   * Returning `false` or rejecting reverts back to the saved order.
   */
  onSaveAppOrder?: (
    nextAppOrder: readonly string[]
  ) => boolean | void | Promise<boolean | void>;
  /**
   * Persists visibility changes (`SettingsRepository.setHiddenApps`).
   * Returning `false` or rejecting reverts back to the saved visibility.
   */
  onToggleAppHidden?: (
    appId: string,
    nextHidden: boolean
  ) => boolean | void | Promise<boolean | void>;
  onRetry?: () => void;
  onClose: () => void;
}

/**
 * Returns true only when the app may be shown and used in the Apps launcher.
 * Matches Flutter `_hideSettingsModuleFromAppsHub` and module access gates.
 */
export function isAppUsable(
  app: PickerAppItem,
  allowedAppIds?: readonly string[]
): boolean {
  if (app.id === 'settings') return false;
  if (app.allowed === false) return false;
  if (app.workspaceEnabled === false) return false;
  if (allowedAppIds !== undefined && !allowedAppIds.includes(app.id)) {
    return false;
  }
  return true;
}

export function filterUsableApps(
  apps: readonly PickerAppItem[],
  allowedAppIds?: readonly string[]
): PickerAppItem[] {
  const seen = new Set<string>();
  const result: PickerAppItem[] = [];
  for (const app of apps) {
    if (seen.has(app.id)) continue;
    if (!isAppUsable(app, allowedAppIds)) continue;
    seen.add(app.id);
    result.push(app);
  }
  return result;
}

/**
 * Arranges usable apps matching Flutter `arrangeApps` (`apps_picker_editor.dart:15-48`):
 * saved `appOrder` first, then `PREFERRED_APP_ORDER`, with hidden apps after visible apps.
 */
export function arrangePickerApps(
  apps: readonly PickerAppItem[],
  appOrder: readonly string[],
  hiddenAppIds: readonly string[]
): PickerAppItem[] {
  const hiddenSet = new Set(hiddenAppIds);
  const originalIndex = new Map<string, number>();
  apps.forEach((app, idx) => originalIndex.set(app.id, idx));

  const rank = (id: string): number => {
    const orderIdx = appOrder.indexOf(id);
    if (orderIdx >= 0) return orderIdx;
    const preferredIdx = PREFERRED_APP_ORDER.indexOf(id);
    return (
      appOrder.length +
      (preferredIdx < 0
        ? PREFERRED_APP_ORDER.length + (originalIndex.get(id) ?? 0)
        : preferredIdx)
    );
  };

  return [...apps].sort((a, b) => {
    const aHidden = hiddenSet.has(a.id) || Boolean(a.hidden);
    const bHidden = hiddenSet.has(b.id) || Boolean(b.hidden);
    if (aHidden !== bHidden) return aHidden ? 1 : -1;
    return rank(a.id) - rank(b.id);
  });
}

/**
 * Filters usable apps by search query matching Flutter `appsHubResults`
 * (`apps_hub_results.dart:19-36`), including matching `notesTitle` for `documents`.
 */
export function filterPickerApps(
  apps: readonly PickerAppItem[],
  query: string,
  notesTitle: string
): PickerAppItem[] {
  if (query.trim().length === 0) return [...apps];
  return apps.filter((app) =>
    matchesSearchQuery(
      [
        app.name,
        app.description,
        app.id,
        app.id === 'documents' ? notesTitle : undefined,
      ],
      query
    )
  );
}

/**
 * Computes equal-width slot columns matching Flutter `AppLauncherPins.columnsFor`
 * (`app_launcher_pins.dart:35-41`).
 */
export function computePinnedColumns(width: number, fontScale = 1): number {
  const MIN_SLOT_WIDTH = 64;
  const MAX_COLUMNS = 8;
  if (!Number.isFinite(width) || width <= 0) return 1;
  const safeScale = Math.max(1, Number.isFinite(fontScale) ? fontScale : 1);
  const fit = Math.floor(width / (MIN_SLOT_WIDTH * safeScale));
  return Math.max(1, Math.min(MAX_COLUMNS, fit));
}

export function moveItemInList<T>(
  list: readonly T[],
  fromIndex: number,
  toIndex: number
): T[] {
  if (
    fromIndex < 0 ||
    fromIndex >= list.length ||
    toIndex < 0 ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return [...list];
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  if (moved !== undefined) {
    next.splice(toIndex, 0, moved);
  }
  return next;
}
