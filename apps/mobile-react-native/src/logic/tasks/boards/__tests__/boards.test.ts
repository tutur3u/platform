import {
  applyBoardsPageFailure,
  applyBoardsPageSuccess,
  beginBoardsPageLoad,
  BOARDS_AUTO_LOAD_EXTENT_THRESHOLD,
  canLoadMoreBoards,
  compareBoards,
  DEFAULT_BOARDS_PAGE_SIZE,
  filterBoards,
  getNextBoardsPageNumber,
  getTotalBoardPages,
  hasNextBoardPage,
  hasPreviousBoardPage,
  isBoardActive,
  isBoardArchived,
  isBoardRecentlyDeleted,
  matchesBoardSearch,
  normalizeBoardsPage,
  normalizeBoardsPageSize,
  searchBoards,
  selectVisibleBoards,
  shouldAutoLoadMoreBoards,
  sortBoards,
  type TaskBoardsPagingState,
  type TaskBoardSummary,
} from '../index';

function makeBoard(
  overrides: Partial<TaskBoardSummary> = {}
): TaskBoardSummary {
  return {
    id: 'board-1',
    wsId: 'ws-1',
    name: 'Sprint Board',
    icon: null,
    ticketPrefix: null,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    archivedAt: null,
    deletedAt: null,
    listCount: 0,
    taskCount: 0,
    ...overrides,
  };
}

describe('tasks/boards status and filtering', () => {
  const active = makeBoard({ id: 'b-active', name: 'Active' });
  const archived = makeBoard({
    id: 'b-archived',
    name: 'Archived',
    archivedAt: new Date('2026-05-01T00:00:00.000Z'),
  });
  const deleted = makeBoard({
    id: 'b-deleted',
    name: 'Deleted',
    deletedAt: new Date('2026-05-02T00:00:00.000Z'),
  });
  const archivedAndDeleted = makeBoard({
    id: 'b-both',
    name: 'Archived Then Deleted',
    archivedAt: new Date('2026-05-01T00:00:00.000Z'),
    deletedAt: new Date('2026-05-03T00:00:00.000Z'),
  });
  const all = [active, archived, deleted, archivedAndDeleted];

  test('classifies a board with both archivedAt and deletedAt as recentlyDeleted only', () => {
    expect(isBoardActive(active)).toBe(true);
    expect(isBoardArchived(archived)).toBe(true);
    expect(isBoardRecentlyDeleted(deleted)).toBe(true);

    expect(isBoardActive(archivedAndDeleted)).toBe(false);
    expect(isBoardArchived(archivedAndDeleted)).toBe(false);
    expect(isBoardRecentlyDeleted(archivedAndDeleted)).toBe(true);
  });

  test('filters boards for all four filter values', () => {
    expect(filterBoards(all, 'all').map((b) => b.id)).toEqual([
      'b-active',
      'b-archived',
      'b-deleted',
      'b-both',
    ]);
    expect(filterBoards(all, 'active').map((b) => b.id)).toEqual(['b-active']);
    expect(filterBoards(all, 'archived').map((b) => b.id)).toEqual([
      'b-archived',
    ]);
    expect(filterBoards(all, 'recentlyDeleted').map((b) => b.id)).toEqual([
      'b-deleted',
      'b-both',
    ]);
  });

  test('returns empty array for empty input without mutating', () => {
    const empty: TaskBoardSummary[] = [];
    expect(filterBoards(empty, 'active')).toEqual([]);
    expect(filterBoards(empty, 'all')).not.toBe(empty);
  });
});

describe('tasks/boards sorting', () => {
  test('keeps missing names last in both nameAsc and nameDesc and breaks ties by id', () => {
    const boards = [
      makeBoard({ id: 'id-3', name: 'Beta' }),
      makeBoard({ id: 'id-2', name: null }),
      makeBoard({ id: 'id-1', name: null }),
      makeBoard({ id: 'id-5', name: 'alpha' }),
      makeBoard({ id: 'id-4', name: 'ALPHA' }),
    ];

    expect(sortBoards(boards, 'nameAsc').map((b) => b.id)).toEqual([
      'id-4',
      'id-5',
      'id-3',
      'id-1',
      'id-2',
    ]);

    expect(sortBoards(boards, 'nameDesc').map((b) => b.id)).toEqual([
      'id-3',
      'id-4',
      'id-5',
      'id-1',
      'id-2',
    ]);
  });

  test('keeps missing or invalid dates last in both newest and oldest and breaks ties by id', () => {
    const tEarly = new Date('2025-12-31T23:59:59.000Z');
    const tLate = new Date('2026-01-01T00:00:00.000Z');
    const boards = [
      makeBoard({ id: 'b-null-2', createdAt: null }),
      makeBoard({ id: 'b-late-b', createdAt: tLate }),
      makeBoard({ id: 'b-invalid', createdAt: new Date('not-a-date') }),
      makeBoard({ id: 'b-early', createdAt: tEarly }),
      makeBoard({
        id: 'b-late-a',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      }),
      makeBoard({ id: 'b-null-1', createdAt: null }),
    ];

    expect(sortBoards(boards, 'newest').map((b) => b.id)).toEqual([
      'b-late-a',
      'b-late-b',
      'b-early',
      'b-invalid',
      'b-null-1',
      'b-null-2',
    ]);

    expect(sortBoards(boards, 'oldest').map((b) => b.id)).toEqual([
      'b-early',
      'b-late-a',
      'b-late-b',
      'b-invalid',
      'b-null-1',
      'b-null-2',
    ]);
  });

  test('preserves server order for original sort', () => {
    const boards = [
      makeBoard({ id: 'z', name: 'Zebra', createdAt: null }),
      makeBoard({
        id: 'a',
        name: 'Alpha',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      }),
    ];
    expect(sortBoards(boards, 'original').map((b) => b.id)).toEqual(['z', 'a']);
    expect(
      compareBoards(
        boards[0] as TaskBoardSummary,
        boards[1] as TaskBoardSummary,
        'original'
      )
    ).toBe(0);
  });

  test('sorts Vietnamese accented names deterministically via lowercase UTF-16 code units', () => {
    const boards = [
      makeBoard({ id: '1', name: 'Đơn hàng' }),
      makeBoard({ id: '2', name: 'Dự án' }),
      makeBoard({ id: '3', name: 'đơn hàng' }),
      makeBoard({ id: '4', name: 'Ánh sáng' }),
    ];
    // Lowercased UTF-16: 'dự án' (U+0064) < 'ánh sáng' (U+00E1) < 'đơn hàng' (U+0111)
    expect(sortBoards(boards, 'nameAsc').map((b) => b.id)).toEqual([
      '2',
      '4',
      '1',
      '3',
    ]);
    expect(sortBoards(boards, 'nameDesc').map((b) => b.id)).toEqual([
      '1',
      '3',
      '4',
      '2',
    ]);
  });

  test('handles duplicate ids and very long lists stably', () => {
    const longList: TaskBoardSummary[] = [];
    for (let i = 0; i < 600; i += 1) {
      longList.push(
        makeBoard({
          id: `b-${String(600 - i).padStart(4, '0')}`,
          name:
            i % 10 === 0 ? null : `Board ${String(i % 50).padStart(2, '0')}`,
          createdAt:
            i % 15 === 0
              ? null
              : new Date(Date.UTC(2026, 0, 1) + (i % 40) * 86_400_000),
        })
      );
    }

    const sortedByName = sortBoards(longList, 'nameAsc');
    expect(sortedByName).toHaveLength(600);
    // All 60 null-name boards must occupy indices 540..599 ordered by id ascending.
    const trailing = sortedByName.slice(540);
    expect(trailing.every((b) => b.name === null)).toBe(true);
    for (let i = 1; i < trailing.length; i += 1) {
      const prev = trailing[i - 1];
      const curr = trailing[i];
      expect(
        prev !== undefined && curr !== undefined && prev.id <= curr.id
      ).toBe(true);
    }
  });
});

describe('tasks/boards search and combined pipeline', () => {
  const boards = [
    makeBoard({ id: '1', name: 'Kế hoạch quý 4', ticketPrefix: 'KHQ4' }),
    makeBoard({ id: '2', name: 'Mobile Rewrite', ticketPrefix: 'MOB' }),
    makeBoard({ id: '3', name: null, ticketPrefix: 'OPS' }),
    makeBoard({
      id: '4',
      name: 'Archived Mobile',
      ticketPrefix: 'MOB',
      archivedAt: new Date('2026-02-01T00:00:00.000Z'),
    }),
  ];

  test('trims and lowercases query and matches name or ticketPrefix', () => {
    expect(searchBoards(boards, '   ').map((b) => b.id)).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
    expect(searchBoards(boards, '  mob ').map((b) => b.id)).toEqual(['2', '4']);
    expect(searchBoards(boards, 'ops').map((b) => b.id)).toEqual(['3']);
    expect(searchBoards(boards, 'KẾ HOẠCH').map((b) => b.id)).toEqual(['1']);
    expect(searchBoards(boards, 'ke hoach').map((b) => b.id)).toEqual(['1']);
    expect(matchesBoardSearch(boards[2] as TaskBoardSummary, 'missing')).toBe(
      false
    );
  });

  test('combines filter, search, and sort in order', () => {
    const visible = selectVisibleBoards(boards, {
      filter: 'active',
      query: 'mob',
      sort: 'nameAsc',
    });
    expect(visible.map((b) => b.id)).toEqual(['2']);
  });
});

describe('tasks/boards paging rules', () => {
  test('clamps page and pageSize to Flutter bounds', () => {
    expect(normalizeBoardsPage(0)).toBe(1);
    expect(normalizeBoardsPage(-5)).toBe(1);
    expect(normalizeBoardsPage(Number.NaN)).toBe(1);
    expect(normalizeBoardsPage(3.9)).toBe(3);

    expect(normalizeBoardsPageSize(0)).toBe(1);
    expect(normalizeBoardsPageSize(-10)).toBe(1);
    expect(normalizeBoardsPageSize(201)).toBe(200);
    expect(normalizeBoardsPageSize(Number.POSITIVE_INFINITY)).toBe(
      DEFAULT_BOARDS_PAGE_SIZE
    );
    expect(normalizeBoardsPageSize(25)).toBe(25);
  });

  test('computes totalPages, hasPreviousPage, and hasNextPage accurately', () => {
    expect(getTotalBoardPages(0, 20)).toBe(1);
    expect(getTotalBoardPages(-3, 20)).toBe(1);
    expect(getTotalBoardPages(20, 20)).toBe(1);
    expect(getTotalBoardPages(21, 20)).toBe(2);
    expect(getTotalBoardPages(40, 20)).toBe(2);

    expect(hasPreviousBoardPage(1)).toBe(false);
    expect(hasPreviousBoardPage(2)).toBe(true);

    expect(hasNextBoardPage(1, 0, 20)).toBe(false);
    expect(hasNextBoardPage(1, 20, 20)).toBe(false);
    expect(hasNextBoardPage(1, 21, 20)).toBe(true);
    expect(hasNextBoardPage(2, 21, 20)).toBe(false);
  });

  test('gates load-more and scroll auto-load on permission, workspace, status, and search', () => {
    const baseState: TaskBoardsPagingState = {
      status: 'loaded',
      workspaceId: 'ws-1',
      boards: [makeBoard({ id: 'b-1' })],
      currentPage: 1,
      pageSize: 20,
      totalCount: 45,
      isLoadingMore: false,
    };

    expect(canLoadMoreBoards(baseState, 'ws-1', true)).toBe(true);
    expect(canLoadMoreBoards(baseState, 'ws-1', false)).toBe(false);
    expect(canLoadMoreBoards(baseState, 'ws-2', true)).toBe(false);
    expect(
      canLoadMoreBoards({ ...baseState, isLoadingMore: true }, 'ws-1', true)
    ).toBe(false);
    expect(
      canLoadMoreBoards({ ...baseState, status: 'mutating' }, 'ws-1', true)
    ).toBe(false);

    expect(
      shouldAutoLoadMoreBoards({
        state: baseState,
        targetWorkspaceId: 'ws-1',
        canManageProjects: true,
        query: '',
        extentAfter: BOARDS_AUTO_LOAD_EXTENT_THRESHOLD,
      })
    ).toBe(true);
    expect(
      shouldAutoLoadMoreBoards({
        state: baseState,
        targetWorkspaceId: 'ws-1',
        canManageProjects: true,
        query: '',
        extentAfter: BOARDS_AUTO_LOAD_EXTENT_THRESHOLD + 1,
      })
    ).toBe(false);
    expect(
      shouldAutoLoadMoreBoards({
        state: baseState,
        targetWorkspaceId: 'ws-1',
        canManageProjects: true,
        query: 'sprint',
        extentAfter: 0,
      })
    ).toBe(false);
    expect(
      shouldAutoLoadMoreBoards({
        state: { ...baseState, status: 'error' },
        targetWorkspaceId: 'ws-1',
        canManageProjects: true,
        query: '',
        extentAfter: 0,
      })
    ).toBe(false);
  });

  test('does not advance currentPage on failed load-more so retry fetches the same page', () => {
    const initial: TaskBoardsPagingState = {
      status: 'loaded',
      workspaceId: 'ws-1',
      boards: [makeBoard({ id: 'b-1' })],
      currentPage: 1,
      pageSize: 1,
      totalCount: 3,
      isLoadingMore: false,
    };

    const nextPage = getNextBoardsPageNumber(initial, false);
    expect(nextPage).toBe(2);

    const loading = beginBoardsPageLoad(initial, 'ws-1', { reset: false });
    expect(loading.isLoadingMore).toBe(true);
    expect(loading.currentPage).toBe(1);
    expect(loading.boards.map((b) => b.id)).toEqual(['b-1']);

    const failed = applyBoardsPageFailure(loading, 'ws-1', false);
    expect(failed.status).toBe('error');
    expect(failed.currentPage).toBe(1);
    expect(failed.isLoadingMore).toBe(false);
    expect(getNextBoardsPageNumber(failed, false)).toBe(2);

    const retried = applyBoardsPageSuccess(
      loading,
      {
        workspaceId: 'ws-1',
        boards: [makeBoard({ id: 'b-2' })],
        page: 2,
        pageSize: 1,
        totalCount: 3,
      },
      false
    );
    expect(retried.currentPage).toBe(2);
    expect(retried.boards.map((b) => b.id)).toEqual(['b-1', 'b-2']);

    const reset = applyBoardsPageSuccess(
      retried,
      {
        workspaceId: 'ws-1',
        boards: [makeBoard({ id: 'b-fresh' })],
        page: 1,
        pageSize: 1,
        totalCount: 1,
      },
      true
    );
    expect(reset.currentPage).toBe(1);
    expect(reset.boards.map((b) => b.id)).toEqual(['b-fresh']);

    // Same-workspace refresh preserves loaded status and visible boards instead of flashing loading.
    const sameWsRefresh = beginBoardsPageLoad(reset, 'ws-1', { reset: true });
    expect(sameWsRefresh.status).toBe('loaded');
    expect(sameWsRefresh.boards.map((b) => b.id)).toEqual(['b-fresh']);
    expect(sameWsRefresh.totalCount).toBe(1);
    expect(sameWsRefresh.isLoadingMore).toBe(false);

    // Switching workspace or retrying from error clears boards and enters loading.
    const otherWsLoad = beginBoardsPageLoad(reset, 'ws-2', { reset: true });
    expect(otherWsLoad.status).toBe('loading');
    expect(otherWsLoad.boards).toEqual([]);
    const errorRetry = beginBoardsPageLoad(
      { ...reset, status: 'error' },
      'ws-1',
      { reset: true }
    );
    expect(errorRetry.status).toBe('loading');
    expect(errorRetry.boards).toEqual([]);
  });
});
