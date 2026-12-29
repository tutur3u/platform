import { type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';

export type TaskPortfolioTab = 'projects' | 'initiatives';

export type TaskProjectStatus =
  | 'active'
  | 'backlog'
  | 'planned'
  | 'in_progress'
  | 'in_review'
  | 'in_testing'
  | 'completed'
  | 'cancelled'
  | 'on_hold';

export type TaskProjectPriority = 'critical' | 'high' | 'normal' | 'low';
export type TaskProjectHealth = 'on_track' | 'at_risk' | 'off_track';
export type TaskInitiativeStatus =
  | 'active'
  | 'completed'
  | 'on_hold'
  | 'cancelled';

export interface TaskPortfolioUserOption {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
}

export interface TaskProjectLinkedTask {
  id: string;
  name: string;
  listName?: string | null;
  completed?: boolean;
}

export interface TaskProjectSummary {
  id: string;
  name: string;
  description?: string | null;
  status: TaskProjectStatus;
  priority?: TaskProjectPriority | null;
  healthStatus?: TaskProjectHealth | null;
  leadId?: string | null;
  lead?: TaskPortfolioUserOption | null;
  startDate?: string | null;
  endDate?: string | null;
  archived?: boolean;
  tasksCount: number;
  completedTasksCount: number;
  linkedTasks: readonly TaskProjectLinkedTask[];
  readonly [extra: string]: unknown;
}

export interface TaskInitiativeLinkedProject {
  id: string;
  name: string;
  status?: string | null;
}

export interface TaskInitiativeSummary {
  id: string;
  name: string;
  description?: string | null;
  status: TaskInitiativeStatus;
  projectsCount: number;
  linkedProjects: readonly TaskInitiativeLinkedProject[];
  readonly [extra: string]: unknown;
}

export interface TaskLinkOption {
  id: string;
  name: string;
  listName?: string | null;
  boardName?: string | null;
}

export interface TaskProjectUpdate {
  id: string;
  creatorId: string;
  creatorName?: string | null;
  content: string;
  createdAtLabel: string;
  isEdited?: boolean;
}

export interface TaskProjectDraft {
  id?: string;
  name: string;
  description: string | null;
  status: TaskProjectStatus | null;
  priority: TaskProjectPriority | null;
  healthStatus: TaskProjectHealth | null;
  leadId: string | null;
  startDate: string | null;
  endDate: string | null;
  archived: boolean | null;
  readonly [extra: string]: unknown;
}

export interface TaskInitiativeDraft {
  id?: string;
  name: string;
  description: string | null;
  status: TaskInitiativeStatus;
  readonly [extra: string]: unknown;
}

export function resolveValidLeadId(
  leadId: string | null | undefined,
  users: readonly TaskPortfolioUserOption[]
): string | null {
  if (!leadId) return null;
  return users.some((u) => u.id === leadId) ? leadId : null;
}

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parsePortfolioDate(
  raw: string | null | undefined
): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const match = DATE_ONLY_PATTERN.exec(trimmed);
  if (match) {
    const year = Number.parseInt(match[1] ?? '', 10);
    const month = Number.parseInt(match[2] ?? '', 10);
    const day = Number.parseInt(match[3] ?? '', 10);
    const date = new Date(year, month - 1, day);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }
  return parseTimestamp(trimmed);
}

/**
 * Formats a calendar date in locale yMd format (e.g. `5/1/2026` in EN, `1/5/2026` in VI).
 */
export function formatPortfolioDate(
  raw: string | null | undefined,
  locale: Locale = 'en'
): string | null {
  if (!raw) return null;
  const date = parsePortfolioDate(raw);
  if (!date) return raw;
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).format(date);
  } catch {
    return raw;
  }
}

export function formatPortfolioTimeline(
  startDate: string | null | undefined,
  endDate: string | null | undefined,
  locale: Locale = 'en'
): string | null {
  const startText = formatPortfolioDate(startDate, locale);
  const endText = formatPortfolioDate(endDate, locale);
  if (!startText && !endText) return null;
  if (startText && endText) return `${startText} - ${endText}`;
  return startText ?? endText;
}

/**
 * Keeps end date on or after start date when a later start date is selected.
 */
export function clampEndDateToStart(
  nextStart: string | null,
  currentEnd: string | null
): string | null {
  if (!nextStart || !currentEnd) return currentEnd;
  const startDate = parsePortfolioDate(nextStart);
  const endDate = parsePortfolioDate(currentEnd);
  if (startDate && endDate) {
    return startDate.getTime() > endDate.getTime() ? nextStart : currentEnd;
  }
  return nextStart > currentEnd ? nextStart : currentEnd;
}

/**
 * Keeps a newly picked end date on or after start date.
 */
export function clampPickedEndDate(
  currentStart: string | null,
  nextEnd: string | null
): string | null {
  if (!currentStart || !nextEnd) return nextEnd;
  const startDate = parsePortfolioDate(currentStart);
  const endDate = parsePortfolioDate(nextEnd);
  if (startDate && endDate) {
    return endDate.getTime() < startDate.getTime() ? currentStart : nextEnd;
  }
  return nextEnd < currentStart ? currentStart : nextEnd;
}

export function projectCompletionPercent(
  completed: number,
  total: number
): number {
  if (total <= 0) return 0;
  return Math.round((completed / total) * 100);
}

/**
 * Excludes already-linked tasks and tasks with blank names, then filters
 * case-insensitively across task name, list name, and board name.
 */
export function filterAvailableTasksForLinking(
  workspaceTasks: readonly TaskLinkOption[],
  linkedTaskIds: ReadonlySet<string>,
  query: string
): readonly TaskLinkOption[] {
  const normalized = query.trim().toLowerCase();
  return workspaceTasks.filter((task) => {
    if (linkedTaskIds.has(task.id)) return false;
    if (task.name.trim().length === 0) return false;
    if (!normalized) return true;
    const haystack = [task.name, task.listName, task.boardName]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalized);
  });
}
