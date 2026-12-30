import { getMessages, type Locale } from '../../l10n';
import {
  normalizeListStatus,
  type TaskBoardDetailFilters,
} from '../../logic/tasks/board-detail';
import type { IconName, SorbetHueName } from '../../ui';

export interface BoardFormRecord {
  readonly id: string;
  readonly name: string | null;
  readonly icon?: string | null;
  readonly wsId?: string;
  readonly ticketPrefix?: string | null;
  readonly archived?: boolean;
  readonly recentlyDeleted?: boolean;
  readonly createdAt?: string | Date | null;
  readonly archivedAt?: string | Date | null;
  readonly deletedAt?: string | Date | null;
  readonly listCount?: number;
  readonly taskCount?: number;
  readonly estimationType?: string | null;
  readonly extendedEstimation?: boolean;
  readonly allowZeroEstimates?: boolean;
  readonly countUnestimatedIssues?: boolean;
  readonly [key: string]: unknown;
}

export interface BoardFormDraft {
  readonly id?: string;
  readonly name: string;
  readonly icon: string | null;
}

export const BOARD_NAME_MAX_LENGTH = 255;

export interface BoardIconOption {
  readonly key: string;
  readonly label: string;
  readonly icon: IconName;
}

/**
 * Curated subset of Flutter `platformIconKeys` mapped to Ionicons names.
 * Callers can supply a larger catalog via the `iconOptions` prop.
 */
export const DEFAULT_BOARD_ICON_OPTIONS: readonly BoardIconOption[] = [
  { key: 'Kanban', label: 'Kanban', icon: 'albums-outline' },
  { key: 'Folder', label: 'Folder', icon: 'folder-outline' },
  { key: 'CheckSquare', label: 'Check Square', icon: 'checkbox-outline' },
  { key: 'Calendar', label: 'Calendar', icon: 'calendar-outline' },
  { key: 'Rocket', label: 'Rocket', icon: 'rocket-outline' },
  { key: 'Bug', label: 'Bug', icon: 'bug-outline' },
  { key: 'Code', label: 'Code', icon: 'code-slash-outline' },
  { key: 'Briefcase', label: 'Briefcase', icon: 'briefcase-outline' },
  { key: 'Layers', label: 'Layers', icon: 'layers-outline' },
  { key: 'Star', label: 'Star', icon: 'star-outline' },
  { key: 'Heart', label: 'Heart', icon: 'heart-outline' },
  { key: 'Flag', label: 'Flag', icon: 'flag-outline' },
  { key: 'Flame', label: 'Flame', icon: 'flame-outline' },
  { key: 'BookOpen', label: 'Book Open', icon: 'book-outline' },
  { key: 'Compass', label: 'Compass', icon: 'compass-outline' },
  { key: 'Cpu', label: 'Cpu', icon: 'hardware-chip-outline' },
  { key: 'Database', label: 'Database', icon: 'server-outline' },
  { key: 'FileText', label: 'File Text', icon: 'document-text-outline' },
  { key: 'Globe', label: 'Globe', icon: 'globe-outline' },
  { key: 'Home', label: 'Home', icon: 'home-outline' },
  { key: 'Inbox', label: 'Inbox', icon: 'mail-outline' },
  { key: 'Lightbulb', label: 'Lightbulb', icon: 'bulb-outline' },
  { key: 'ListChecks', label: 'List Checks', icon: 'list-outline' },
  { key: 'Package', label: 'Package', icon: 'cube-outline' },
  { key: 'Palette', label: 'Palette', icon: 'color-palette-outline' },
  { key: 'Settings', label: 'Settings', icon: 'settings-outline' },
  { key: 'Shield', label: 'Shield', icon: 'shield-checkmark-outline' },
  { key: 'Sparkles', label: 'Sparkles', icon: 'sparkles-outline' },
  { key: 'Terminal', label: 'Terminal', icon: 'terminal-outline' },
  { key: 'Trophy', label: 'Trophy', icon: 'trophy-outline' },
  { key: 'Users', label: 'Users', icon: 'people-outline' },
  { key: 'Wrench', label: 'Wrench', icon: 'construct-outline' },
  { key: 'Zap', label: 'Zap', icon: 'flash-outline' },
  { key: 'Grid', label: 'Grid', icon: 'grid-outline' },
  { key: 'Bookmark', label: 'Bookmark', icon: 'bookmark-outline' },
  { key: 'Clipboard', label: 'Clipboard', icon: 'clipboard-outline' },
];

export function resolveBoardIconOption(
  key: string | null | undefined,
  options: readonly BoardIconOption[] = DEFAULT_BOARD_ICON_OPTIONS
): BoardIconOption | null {
  if (!key) return null;
  return options.find((opt) => opt.key === key) ?? null;
}

export function buildSupportedIconKeySet(
  options: readonly BoardIconOption[] = DEFAULT_BOARD_ICON_OPTIONS
): ReadonlySet<string> {
  return new Set(options.map((opt) => opt.key));
}

export type BoardDetailSortField =
  | 'name'
  | 'priority'
  | 'end_date'
  | 'assignees'
  | 'created_at';

export const BOARD_DETAIL_SORT_FIELDS: readonly BoardDetailSortField[] = [
  'name',
  'priority',
  'end_date',
  'assignees',
  'created_at',
];

export interface BoardDetailSortValue {
  readonly field: BoardDetailSortField;
  readonly ascending: boolean;
}

export const DEFAULT_BOARD_DETAIL_SORT: BoardDetailSortValue = {
  field: 'priority',
  ascending: false,
};

export function isDefaultBoardDetailSort(sort: BoardDetailSortValue): boolean {
  return (
    sort.field === DEFAULT_BOARD_DETAIL_SORT.field &&
    sort.ascending === DEFAULT_BOARD_DETAIL_SORT.ascending
  );
}

/**
 * Mirrors Flutter `_SortOption.onTap`: tapping the selected field flips its
 * direction; tapping a different field selects it ascending.
 */
export function toggleBoardSortField(
  current: BoardDetailSortValue,
  field: BoardDetailSortField
): BoardDetailSortValue {
  const isSelected = current.field === field;
  return {
    field,
    ascending: !(isSelected && current.ascending),
  };
}

export interface BoardFilterListOption {
  readonly id: string;
  readonly name: string | null;
  readonly status?: string | null;
}

export interface BoardFilterProjectOption {
  readonly id: string;
  readonly name: string;
}

export type BoardUnavailablePart =
  | 'labels'
  | 'members'
  | 'projects'
  | 'estimation';

/**
 * Plain serializable filter values passed to callbacks.
 */
export interface BoardFilterValues {
  readonly listIds: readonly string[];
  readonly statuses: readonly string[];
  readonly priorities: readonly string[];
  readonly assigneeIds: readonly string[];
  readonly labelIds: readonly string[];
  readonly projectIds: readonly string[];
  readonly undatedOnly: boolean;
}

export const EMPTY_BOARD_FILTER_VALUES: BoardFilterValues = {
  listIds: [],
  statuses: [],
  priorities: [],
  assigneeIds: [],
  labelIds: [],
  projectIds: [],
  undatedOnly: false,
};

export interface BoardDisplaySettings {
  readonly showCompleted: boolean;
  readonly hideEmptyLists: boolean;
  readonly compactCards: boolean;
}

export const DEFAULT_BOARD_DISPLAY_SETTINGS: BoardDisplaySettings = {
  showCompleted: false,
  hideEmptyLists: true,
  compactCards: false,
};

export function cloneBoardFilterValues(
  filters: BoardFilterValues
): BoardFilterValues {
  return {
    listIds: [...filters.listIds],
    statuses: [...filters.statuses],
    priorities: [...filters.priorities],
    assigneeIds: [...filters.assigneeIds],
    labelIds: [...filters.labelIds],
    projectIds: [...filters.projectIds],
    undatedOnly: filters.undatedOnly,
  };
}

export function hasActiveBoardFilters(filters: BoardFilterValues): boolean {
  return (
    filters.listIds.length > 0 ||
    filters.statuses.length > 0 ||
    filters.priorities.length > 0 ||
    filters.assigneeIds.length > 0 ||
    filters.labelIds.length > 0 ||
    filters.projectIds.length > 0 ||
    filters.undatedOnly
  );
}

export function isDefaultListExclusionOverridden(
  filters: BoardFilterValues
): boolean {
  return filters.listIds.length > 0 || filters.statuses.length > 0;
}

export function toTaskBoardDetailFilters(
  values: BoardFilterValues
): TaskBoardDetailFilters {
  return {
    listIds: new Set(values.listIds),
    statuses: new Set(values.statuses),
    priorities: new Set(values.priorities),
    assigneeIds: new Set(values.assigneeIds),
    labelIds: new Set(values.labelIds),
    projectIds: new Set(values.projectIds),
    undatedOnly: values.undatedOnly,
  };
}

export function fromTaskBoardDetailFilters(
  filters: TaskBoardDetailFilters
): BoardFilterValues {
  return {
    listIds: Array.from(filters.listIds),
    statuses: Array.from(filters.statuses),
    priorities: Array.from(filters.priorities),
    assigneeIds: Array.from(filters.assigneeIds),
    labelIds: Array.from(filters.labelIds),
    projectIds: Array.from(filters.projectIds),
    undatedOnly: filters.undatedOnly,
  };
}

export function getAvailableListStatuses(
  lists: readonly BoardFilterListOption[]
): readonly string[] {
  const unique = new Set<string>();
  for (const list of lists) {
    const normalized = list.status?.trim().toLowerCase();
    if (normalized && normalized.length > 0) {
      unique.add(normalized);
    }
  }
  return Array.from(unique).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export interface BoardListStatusMeta {
  readonly label: string;
  readonly tone: SorbetHueName;
}

export function getBoardListStatusMeta(
  rawStatus: string,
  locale: Locale = 'en'
): BoardListStatusMeta {
  const m = getMessages(locale);
  const normalized = normalizeListStatus(rawStatus);
  switch (normalized) {
    case 'documents':
      return { label: m.taskBoardDetailStatusDocuments, tone: 'purple' };
    case 'not_started':
      return { label: m.taskBoardDetailStatusNotStarted, tone: 'gray' };
    case 'active':
      return { label: m.taskBoardDetailStatusActive, tone: 'blue' };
    case 'review':
      return { label: m.taskBoardDetailStatusReview, tone: 'orange' };
    case 'done':
      return { label: m.taskBoardDetailStatusDone, tone: 'green' };
    case 'closed':
      return { label: m.taskBoardDetailStatusClosed, tone: 'red' };
    default:
      return { label: rawStatus, tone: 'gray' };
  }
}

export type BoardFilterOptionKind =
  | 'plain'
  | 'status'
  | 'priority'
  | 'assignee'
  | 'label';

export interface BoardFilterOptionItem {
  readonly id: string;
  readonly label: string;
  readonly kind: BoardFilterOptionKind;
  readonly tone?: SorbetHueName;
  readonly avatarUrl?: string | null;
}

export function formatFilterSelectionSummary(
  selectedIds: readonly string[],
  options: readonly BoardFilterOptionItem[],
  noneLabel: string
): string {
  if (selectedIds.length === 0) {
    return noneLabel;
  }

  const selectedSet = new Set(selectedIds);
  const selectedLabels = options
    .filter((option) => selectedSet.has(option.id))
    .map((option) => option.label.trim())
    .filter((label) => label.length > 0);

  if (selectedLabels.length === 0) {
    return String(selectedIds.length);
  }
  if (selectedLabels.length <= 2) {
    return selectedLabels.join(', ');
  }
  return `${selectedLabels.slice(0, 2).join(', ')} +${selectedLabels.length - 2}`;
}
