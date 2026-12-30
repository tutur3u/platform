// Mirrors apps/mobile/lib/features/tasks_boards/cubit/task_boards_state.dart, task_boards_cubit.dart, view/task_boards_sort.dart, view/task_boards_view.dart, features/tasks/utils/task_search.dart, and data/models/task_board_summary.dart

import { foldSearchText } from '../../shared/searchText';

export const DEFAULT_BOARDS_PAGE_SIZE = 20;
export const MIN_BOARDS_PAGE_SIZE = 1;
export const MAX_BOARDS_PAGE_SIZE = 200;
export const BOARDS_AUTO_LOAD_EXTENT_THRESHOLD = 280;

export type TaskBoardsFilter =
  | 'all'
  | 'active'
  | 'archived'
  | 'recentlyDeleted';

export type TaskBoardsSort =
  | 'original'
  | 'nameAsc'
  | 'nameDesc'
  | 'newest'
  | 'oldest';

export type TaskBoardsStatus =
  | 'initial'
  | 'loading'
  | 'loaded'
  | 'mutating'
  | 'error';

export interface TaskBoardSummary {
  readonly id: string;
  readonly wsId: string;
  readonly name: string | null;
  readonly icon: string | null;
  readonly ticketPrefix: string | null;
  readonly createdAt: Date | null;
  readonly archivedAt: Date | null;
  readonly deletedAt: Date | null;
  readonly listCount: number;
  readonly taskCount: number;
}

export interface TaskBoardsPagingState {
  readonly status: TaskBoardsStatus;
  readonly workspaceId: string | null;
  readonly boards: readonly TaskBoardSummary[];
  readonly currentPage: number;
  readonly pageSize: number;
  readonly totalCount: number;
  readonly isLoadingMore: boolean;
}

export interface TaskBoardsPageData {
  readonly workspaceId: string;
  readonly boards: readonly TaskBoardSummary[];
  readonly page: number;
  readonly pageSize: number;
  readonly totalCount: number;
}

export interface SelectVisibleBoardsOptions {
  readonly filter: TaskBoardsFilter;
  readonly query: string;
  readonly sort: TaskBoardsSort;
}

export interface AutoLoadBoardsCheck {
  readonly state: TaskBoardsPagingState;
  readonly targetWorkspaceId: string;
  readonly canManageProjects: boolean;
  readonly query: string;
  readonly extentAfter: number;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

// Matches Dart String.compareTo (UTF-16 code unit order).
function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function validTimestamp(date: Date | null): number | null {
  if (date === null) return null;
  const ms = date.getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function isBoardArchived(board: TaskBoardSummary): boolean {
  return board.archivedAt !== null && board.deletedAt === null;
}

export function isBoardRecentlyDeleted(board: TaskBoardSummary): boolean {
  return board.deletedAt !== null;
}

export function isBoardActive(board: TaskBoardSummary): boolean {
  return !isBoardArchived(board) && !isBoardRecentlyDeleted(board);
}

export function filterBoards(
  boards: readonly TaskBoardSummary[],
  filter: TaskBoardsFilter
): TaskBoardSummary[] {
  switch (filter) {
    case 'all':
      return [...boards];
    case 'active':
      return boards.filter(isBoardActive);
    case 'archived':
      return boards.filter(isBoardArchived);
    case 'recentlyDeleted':
      return boards.filter(isBoardRecentlyDeleted);
    default:
      return assertNever(filter);
  }
}

export function normalizeBoardSearchQuery(query: string): string {
  return foldSearchText(query);
}

export function matchesBoardSearch(
  board: TaskBoardSummary,
  query: string
): boolean {
  const normalized = normalizeBoardSearchQuery(query);
  if (normalized.length === 0) return true;
  const fields: readonly (string | null)[] = [board.name, board.ticketPrefix];
  for (const field of fields) {
    if (field !== null && foldSearchText(field).includes(normalized)) {
      return true;
    }
  }
  return false;
}

export function searchBoards(
  boards: readonly TaskBoardSummary[],
  query: string
): TaskBoardSummary[] {
  const normalized = normalizeBoardSearchQuery(query);
  if (normalized.length === 0) return [...boards];
  return boards.filter((board) => matchesBoardSearch(board, normalized));
}

function compareNullableValues<T>(
  left: T | null,
  right: T | null,
  leftId: string,
  rightId: string,
  descending: boolean,
  compareValues: (a: T, b: T) => number
): number {
  if (left === null || right === null) {
    if (left === right) return compareCodeUnits(leftId, rightId);
    return left === null ? 1 : -1;
  }
  const order = compareValues(left, right);
  if (order === 0) return compareCodeUnits(leftId, rightId);
  return descending ? -order : order;
}

export function compareBoards(
  a: TaskBoardSummary,
  b: TaskBoardSummary,
  sort: TaskBoardsSort
): number {
  switch (sort) {
    case 'original':
      return 0;
    case 'nameAsc':
      return compareNullableValues(
        a.name === null ? null : a.name.toLowerCase(),
        b.name === null ? null : b.name.toLowerCase(),
        a.id,
        b.id,
        false,
        compareCodeUnits
      );
    case 'nameDesc':
      return compareNullableValues(
        a.name === null ? null : a.name.toLowerCase(),
        b.name === null ? null : b.name.toLowerCase(),
        a.id,
        b.id,
        true,
        compareCodeUnits
      );
    case 'newest':
      return compareNullableValues(
        validTimestamp(a.createdAt),
        validTimestamp(b.createdAt),
        a.id,
        b.id,
        true,
        (left, right) => (left < right ? -1 : left > right ? 1 : 0)
      );
    case 'oldest':
      return compareNullableValues(
        validTimestamp(a.createdAt),
        validTimestamp(b.createdAt),
        a.id,
        b.id,
        false,
        (left, right) => (left < right ? -1 : left > right ? 1 : 0)
      );
    default:
      return assertNever(sort);
  }
}

export function sortBoards(
  boards: readonly TaskBoardSummary[],
  sort: TaskBoardsSort
): TaskBoardSummary[] {
  if (sort === 'original') return [...boards];
  return [...boards].sort((a, b) => compareBoards(a, b, sort));
}

export function selectVisibleBoards(
  boards: readonly TaskBoardSummary[],
  options: SelectVisibleBoardsOptions
): TaskBoardSummary[] {
  const filtered = filterBoards(boards, options.filter);
  const searched = searchBoards(filtered, options.query);
  return sortBoards(searched, options.sort);
}

export function normalizeBoardsPage(page: number): number {
  if (!Number.isFinite(page)) return 1;
  const truncated = Math.trunc(page);
  return truncated < 1 ? 1 : truncated;
}

export function normalizeBoardsPageSize(
  pageSize: number = DEFAULT_BOARDS_PAGE_SIZE
): number {
  if (!Number.isFinite(pageSize)) return DEFAULT_BOARDS_PAGE_SIZE;
  const truncated = Math.trunc(pageSize);
  if (truncated < MIN_BOARDS_PAGE_SIZE) return MIN_BOARDS_PAGE_SIZE;
  if (truncated > MAX_BOARDS_PAGE_SIZE) return MAX_BOARDS_PAGE_SIZE;
  return truncated;
}

export function getTotalBoardPages(
  totalCount: number,
  pageSize: number = DEFAULT_BOARDS_PAGE_SIZE
): number {
  if (!Number.isFinite(totalCount) || totalCount <= 0) return 1;
  return Math.ceil(totalCount / normalizeBoardsPageSize(pageSize));
}

export function hasPreviousBoardPage(currentPage: number): boolean {
  return currentPage > 1;
}

export function hasNextBoardPage(
  currentPage: number,
  totalCount: number,
  pageSize: number = DEFAULT_BOARDS_PAGE_SIZE
): boolean {
  return currentPage < getTotalBoardPages(totalCount, pageSize);
}

export function canLoadMoreBoards(
  state: TaskBoardsPagingState,
  targetWorkspaceId: string,
  canManageProjects: boolean
): boolean {
  return (
    canManageProjects &&
    state.workspaceId === targetWorkspaceId &&
    !state.isLoadingMore &&
    hasNextBoardPage(state.currentPage, state.totalCount, state.pageSize) &&
    state.status !== 'mutating'
  );
}

export function shouldAutoLoadMoreBoards(check: AutoLoadBoardsCheck): boolean {
  if (normalizeBoardSearchQuery(check.query).length > 0) return false;
  if (check.state.status !== 'loaded') return false;
  if (check.extentAfter > BOARDS_AUTO_LOAD_EXTENT_THRESHOLD) return false;
  return canLoadMoreBoards(
    check.state,
    check.targetWorkspaceId,
    check.canManageProjects
  );
}

export function getNextBoardsPageNumber(
  state: TaskBoardsPagingState,
  reset: boolean
): number {
  return reset ? 1 : normalizeBoardsPage(state.currentPage) + 1;
}

export function beginBoardsPageLoad(
  state: TaskBoardsPagingState,
  targetWorkspaceId: string,
  options: { readonly reset: boolean; readonly pageSize?: number }
): TaskBoardsPagingState {
  const workspaceChanged = state.workspaceId !== targetWorkspaceId;
  const isLoadingMore = !options.reset && !workspaceChanged;
  const preserveLoaded =
    !workspaceChanged && state.status !== 'initial' && state.status !== 'error';
  const normalizedSize = normalizeBoardsPageSize(
    options.pageSize ?? state.pageSize
  );
  // Keep currentPage unchanged when loading more so retry re-requests the failed page.
  // Keep visible boards and loaded status on same-workspace refreshes to avoid wiping the list.
  return {
    status: isLoadingMore || preserveLoaded ? state.status : 'loading',
    workspaceId: targetWorkspaceId,
    boards: isLoadingMore || preserveLoaded ? state.boards : [],
    currentPage: isLoadingMore ? state.currentPage : 1,
    pageSize: normalizedSize,
    totalCount: isLoadingMore || preserveLoaded ? state.totalCount : 0,
    isLoadingMore,
  };
}

export function applyBoardsPageSuccess(
  state: TaskBoardsPagingState,
  pageData: TaskBoardsPageData,
  reset: boolean
): TaskBoardsPagingState {
  const workspaceChanged = state.workspaceId !== pageData.workspaceId;
  return {
    status: 'loaded',
    workspaceId: pageData.workspaceId,
    boards:
      reset || workspaceChanged
        ? [...pageData.boards]
        : [...state.boards, ...pageData.boards],
    currentPage: normalizeBoardsPage(pageData.page),
    pageSize: normalizeBoardsPageSize(pageData.pageSize),
    totalCount: Math.max(0, Math.trunc(pageData.totalCount)),
    isLoadingMore: false,
  };
}

export function applyBoardsPageFailure(
  state: TaskBoardsPagingState,
  targetWorkspaceId: string,
  hasCachedReset: boolean
): TaskBoardsPagingState {
  return {
    ...state,
    status: hasCachedReset ? 'loaded' : 'error',
    workspaceId: targetWorkspaceId,
    isLoadingMore: false,
  };
}
