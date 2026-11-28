export type SurfaceLocale = 'en' | 'vi';

export const labsCopy = {
  en: {
    title: 'Labs',
    serverLabel: 'Simulation server',
    noServers: 'No simulation servers are available yet.',
    statusIdle: 'Idle',
    statusRunning: 'Running',
    statusPaused: 'Paused',
    statusStopped: 'Stopped',
    ticksUsed: 'Ticks used',
    budgetLabel: 'Tick budget',
    fenceArmed: 'Stop fence armed',
    fenceTripped: 'Stopped by fence',
    fenceHolds: 'The fence holds new work until a researcher resumes it.',
    llmSpend: 'LLM spend',
    fenceReasonBudget: 'The tick budget is spent. Raise the budget to resume.',
    fenceReasonManual: 'A researcher stopped this simulation.',
    fenceReasonError: 'The simulation stopped after an error.',
    budgetNearLimit: 'Less than 10% of the tick budget remains.',
    rosterTitle: 'NPC agents',
    rosterEmpty: 'No agents in this simulation yet.',
    walletLabel: 'Wallet',
    economyTitle: 'Economy',
    totalSupply: 'Total supply',
    circulating: 'In circulation',
    agentActive: 'Active',
    agentIdle: 'Idle',
    agentRetired: 'Retired',
    timelineTitle: 'Research sessions',
    timelineSearchLabel: 'Filter sessions',
    timelineSearchPlaceholder: 'Filter by session name or note',
    timelineEmpty: 'No research sessions yet.',
    timelineNoMatches: 'No sessions match this filter.',
    importBoard: 'Import from Mind',
    importTitle: 'Import a Mind board',
    importDescription: 'The board becomes the starting scenario for agents.',
    importSearchLabel: 'Search boards',
    importSearchPlaceholder: 'Search Mind boards',
    importEmpty: 'No Mind boards to import.',
    importNoMatches: 'No boards match this search.',
    importConfirm: 'Import board',
    importing: 'Importing…',
    importFailed: 'Could not import the board. Try again.',
    cancel: 'Cancel',
    accessTitle: 'Request Labs access',
    accessDescription:
      'Labs runs agent simulations for approved researchers. Tell us what you plan to study.',
    noteLabel: 'Note',
    notePlaceholder: 'Research question, team, or expected scale',
    submitRequest: 'Request access',
    submitting: 'Sending…',
    refresh: 'Check status',
    refreshing: 'Checking…',
    accessNone: 'Not requested',
    accessPending: 'Pending review',
    accessApproved: 'Approved',
    accessRejected: 'Not approved',
    accessApprovedHint: 'You can open Labs now.',
    accessRejectedHint: 'You can send a new request with more detail.',
    openLabs: 'Open Labs',
    requestFailed: 'Could not send the request. Try again.',
    refreshFailed: 'Could not check the status. Try again.',
  },
  vi: {
    title: 'Labs',
    serverLabel: 'Máy chủ mô phỏng',
    noServers: 'Chưa có máy chủ mô phỏng nào.',
    statusIdle: 'Chờ',
    statusRunning: 'Đang chạy',
    statusPaused: 'Tạm dừng',
    statusStopped: 'Đã dừng',
    ticksUsed: 'Số tick đã dùng',
    budgetLabel: 'Ngân sách tick',
    fenceArmed: 'Hàng rào dừng đã bật',
    fenceTripped: 'Đã dừng bởi hàng rào',
    fenceHolds:
      'Hàng rào chặn công việc mới cho đến khi nhà nghiên cứu tiếp tục.',
    llmSpend: 'Chi phí LLM',
    fenceReasonBudget:
      'Đã dùng hết ngân sách tick. Tăng ngân sách để tiếp tục.',
    fenceReasonManual: 'Một nhà nghiên cứu đã dừng mô phỏng này.',
    fenceReasonError: 'Mô phỏng đã dừng sau một lỗi.',
    budgetNearLimit: 'Ngân sách tick còn dưới 10%.',
    rosterTitle: 'Tác nhân NPC',
    rosterEmpty: 'Mô phỏng này chưa có tác nhân nào.',
    walletLabel: 'Ví',
    economyTitle: 'Kinh tế',
    totalSupply: 'Tổng cung',
    circulating: 'Đang lưu thông',
    agentActive: 'Hoạt động',
    agentIdle: 'Nghỉ',
    agentRetired: 'Đã ngừng',
    timelineTitle: 'Phiên nghiên cứu',
    timelineSearchLabel: 'Lọc phiên',
    timelineSearchPlaceholder: 'Lọc theo tên phiên hoặc ghi chú',
    timelineEmpty: 'Chưa có phiên nghiên cứu nào.',
    timelineNoMatches: 'Không có phiên nào khớp bộ lọc.',
    importBoard: 'Nhập từ Mind',
    importTitle: 'Nhập bảng Mind',
    importDescription: 'Bảng sẽ trở thành kịch bản khởi đầu cho các tác nhân.',
    importSearchLabel: 'Tìm bảng',
    importSearchPlaceholder: 'Tìm bảng Mind',
    importEmpty: 'Không có bảng Mind nào để nhập.',
    importNoMatches: 'Không có bảng nào khớp.',
    importConfirm: 'Nhập bảng',
    importing: 'Đang nhập…',
    importFailed: 'Không thể nhập bảng. Hãy thử lại.',
    cancel: 'Hủy',
    accessTitle: 'Yêu cầu quyền truy cập Labs',
    accessDescription:
      'Labs chạy mô phỏng tác nhân cho các nhà nghiên cứu được duyệt. Hãy cho chúng tôi biết bạn định nghiên cứu gì.',
    noteLabel: 'Ghi chú',
    notePlaceholder: 'Câu hỏi nghiên cứu, nhóm hoặc quy mô dự kiến',
    submitRequest: 'Gửi yêu cầu',
    submitting: 'Đang gửi…',
    refresh: 'Kiểm tra trạng thái',
    refreshing: 'Đang kiểm tra…',
    accessNone: 'Chưa yêu cầu',
    accessPending: 'Đang chờ duyệt',
    accessApproved: 'Đã duyệt',
    accessRejected: 'Chưa được duyệt',
    accessApprovedHint: 'Bạn có thể mở Labs ngay.',
    accessRejectedHint: 'Bạn có thể gửi yêu cầu mới kèm thêm chi tiết.',
    openLabs: 'Mở Labs',
    requestFailed: 'Không thể gửi yêu cầu. Hãy thử lại.',
    refreshFailed: 'Không thể kiểm tra trạng thái. Hãy thử lại.',
  },
} as const satisfies Record<SurfaceLocale, Record<string, string>>;

export type LabsCopy = { [K in keyof (typeof labsCopy)['en']]: string };

export function resolveLabsCopy(
  locale: SurfaceLocale,
  overrides?: Partial<LabsCopy>
): LabsCopy {
  return { ...labsCopy[locale], ...overrides };
}

export const labsHref = '/worlds/labs';
export const labsAccessHref = '/worlds/labs/request-access';

export function formatNumber(locale: SurfaceLocale, value: number) {
  return new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US').format(
    value
  );
}

export type SimulationStatus = 'idle' | 'running' | 'paused' | 'stopped';

export type SimulationBudget = {
  status: SimulationStatus;
  ticksUsed: number;
  tickBudget: number;
  /** Durable stop fence; `tripped` holds once the fence has stopped the run. */
  stopFence:
    | { state: 'armed' }
    | { state: 'tripped'; reason: 'budget' | 'manual' | 'error' };
  /** Server-side LLM spend cap for the current budget window. */
  llmSpend?: { used: number; cap: number } | null;
};

export type BudgetReadout = {
  /** 0–100, clamped; 100 when the budget is zero or invalid. */
  percent: number;
  remaining: number;
  nearLimit: boolean;
  exhausted: boolean;
};

export function readBudget(budget: SimulationBudget): BudgetReadout {
  const total = Number.isFinite(budget.tickBudget)
    ? Math.max(0, budget.tickBudget)
    : 0;
  const used = Number.isFinite(budget.ticksUsed)
    ? Math.max(0, budget.ticksUsed)
    : total;
  const remaining = Math.max(0, total - used);
  const percent = total === 0 ? 100 : Math.min(100, (used / total) * 100);
  return {
    percent: Math.round(percent),
    remaining,
    exhausted: remaining === 0,
    nearLimit: remaining > 0 && remaining < total * 0.1,
  };
}

export type ResearchSession = {
  id: string;
  name: string;
  note?: string | null;
  /** ISO timestamp. */
  startedAt: string;
};

export function filterSessions(
  sessions: readonly ResearchSession[],
  query: string
): ResearchSession[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...sessions];
  return sessions.filter((session) =>
    `${session.name}\n${session.note ?? ''}`
      .toLocaleLowerCase()
      .includes(needle)
  );
}

export type LabsAccessStatus = 'none' | 'pending' | 'approved' | 'rejected';

export const accessStatusLabel = {
  none: 'accessNone',
  pending: 'accessPending',
  approved: 'accessApproved',
  rejected: 'accessRejected',
} as const satisfies Record<LabsAccessStatus, keyof LabsCopy>;

export const accessStatusVariant = {
  none: 'secondary',
  pending: 'warning',
  approved: 'success',
  rejected: 'destructive',
} as const satisfies Record<LabsAccessStatus, string>;
