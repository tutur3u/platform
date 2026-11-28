export type SurfaceLocale = 'en' | 'vi';

export const mindCopy = {
  en: {
    libraryTitle: 'Mind boards',
    searchLabel: 'Search boards',
    searchPlaceholder: 'Search by title or description',
    createBoard: 'New board',
    createTitle: 'Create a board',
    createDescription: 'Boards hold the ideas you can simulate in Labs.',
    titleLabel: 'Title',
    titlePlaceholder: 'Festival logistics map',
    descriptionLabel: 'Description',
    descriptionPlaceholder: 'What this board explores',
    titleRequired: 'Add a title to create the board.',
    create: 'Create board',
    creating: 'Creating…',
    cancel: 'Cancel',
    createFailed: 'Could not create the board. Try again.',
    loading: 'Loading boards…',
    loadFailed: 'Could not load boards.',
    retry: 'Try again',
    emptyTitle: 'No boards yet',
    emptyDescription: 'Create a board to start mapping ideas.',
    noMatchesTitle: 'No matching boards',
    noMatchesDescription: 'Try a different search.',
    updated: 'Updated',
    nodes: 'nodes',
    edges: 'edges',
    backToLibrary: 'All boards',
    boardSearchLabel: 'Search this board',
    boardSearchPlaceholder: 'Find a node or note',
    inspectorTitle: 'AI patches',
    promptLabel: 'Ask AI to change this board',
    promptPlaceholder: 'Group the vendor notes by zone',
    sendPrompt: 'Propose patch',
    sendingPrompt: 'Proposing…',
    promptFailed: 'Could not propose a patch. Try again.',
    noPatches: 'Proposed changes appear here for review.',
    apply: 'Apply',
    discard: 'Discard',
    applying: 'Applying…',
    patchApplied: 'Applied',
    patchDiscarded: 'Discarded',
    patchFailed: 'Could not apply this patch.',
    additions: 'added',
    removals: 'removed',
    sendToLabs: 'Send to Labs simulation',
  },
  vi: {
    libraryTitle: 'Bảng Mind',
    searchLabel: 'Tìm bảng',
    searchPlaceholder: 'Tìm theo tiêu đề hoặc mô tả',
    createBoard: 'Bảng mới',
    createTitle: 'Tạo bảng',
    createDescription: 'Bảng chứa các ý tưởng bạn có thể mô phỏng trong Labs.',
    titleLabel: 'Tiêu đề',
    titlePlaceholder: 'Sơ đồ hậu cần lễ hội',
    descriptionLabel: 'Mô tả',
    descriptionPlaceholder: 'Bảng này khám phá điều gì',
    titleRequired: 'Hãy nhập tiêu đề để tạo bảng.',
    create: 'Tạo bảng',
    creating: 'Đang tạo…',
    cancel: 'Hủy',
    createFailed: 'Không thể tạo bảng. Hãy thử lại.',
    loading: 'Đang tải bảng…',
    loadFailed: 'Không thể tải danh sách bảng.',
    retry: 'Thử lại',
    emptyTitle: 'Chưa có bảng nào',
    emptyDescription: 'Tạo một bảng để bắt đầu sắp xếp ý tưởng.',
    noMatchesTitle: 'Không có bảng phù hợp',
    noMatchesDescription: 'Hãy thử từ khóa khác.',
    updated: 'Cập nhật',
    nodes: 'nút',
    edges: 'cạnh',
    backToLibrary: 'Tất cả bảng',
    boardSearchLabel: 'Tìm trong bảng',
    boardSearchPlaceholder: 'Tìm nút hoặc ghi chú',
    inspectorTitle: 'Bản vá AI',
    promptLabel: 'Nhờ AI chỉnh sửa bảng này',
    promptPlaceholder: 'Nhóm ghi chú nhà cung cấp theo khu vực',
    sendPrompt: 'Đề xuất bản vá',
    sendingPrompt: 'Đang đề xuất…',
    promptFailed: 'Không thể đề xuất bản vá. Hãy thử lại.',
    noPatches: 'Các thay đổi được đề xuất sẽ hiện ở đây để xem xét.',
    apply: 'Áp dụng',
    discard: 'Bỏ qua',
    applying: 'Đang áp dụng…',
    patchApplied: 'Đã áp dụng',
    patchDiscarded: 'Đã bỏ qua',
    patchFailed: 'Không thể áp dụng bản vá này.',
    additions: 'thêm',
    removals: 'xóa',
    sendToLabs: 'Gửi sang mô phỏng Labs',
  },
} as const satisfies Record<SurfaceLocale, Record<string, string>>;

export type MindCopy = { [K in keyof (typeof mindCopy)['en']]: string };

export function resolveMindCopy(
  locale: SurfaceLocale,
  overrides?: Partial<MindCopy>
): MindCopy {
  return { ...mindCopy[locale], ...overrides };
}

export const labsHref = '/worlds/labs';

export function mindLibraryHref(wsId: string) {
  return `/worlds/mind/${encodeURIComponent(wsId)}`;
}

export function mindBoardHref(wsId: string, boardId: string) {
  return `${mindLibraryHref(wsId)}/boards/${encodeURIComponent(boardId)}`;
}

/** Opens Labs with this board preselected in the Mind import dialog. */
export function labsHandoffHref(wsId: string, boardId: string) {
  const search = new URLSearchParams({ mindWs: wsId, mindBoard: boardId });
  return `${labsHref}?${search}`;
}

export type MindBoardSummary = {
  id: string;
  title: string;
  description?: string | null;
  /** ISO timestamp of the last edit. */
  updatedAt?: string | null;
  nodeCount?: number;
  edgeCount?: number;
};

export function filterBoards(
  boards: readonly MindBoardSummary[],
  query: string
): MindBoardSummary[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...boards];
  return boards.filter((board) =>
    `${board.title}\n${board.description ?? ''}`
      .toLocaleLowerCase()
      .includes(needle)
  );
}

export function formatUpdatedAt(locale: SurfaceLocale, iso?: string | null) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(date);
}
