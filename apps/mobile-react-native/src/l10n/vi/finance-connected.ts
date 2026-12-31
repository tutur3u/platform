import type { enFinanceConnected } from '../en/finance-connected';

export const viFinanceConnected = {
  connectedLastLoaded: 'Cập nhật lần cuối: {time}.',
  financeArchived: 'Đã lưu trữ',
  financeEstimated: 'Một số khoản bị ẩn, được quy đổi hoặc chưa được tính.',
  financeLastMonth: 'Tháng trước',
  financeNoAccess:
    'Bạn không có quyền xem tài chính trong không gian làm việc này.',
  financeListPaused: 'Danh sách dài này không tự cập nhật.',
  financeNoMatchSoFar: 'Chưa tìm thấy giao dịch phù hợp',
  financeNoMatchSoFarBody: 'Các giao dịch cũ hơn chưa được kiểm tra.',
  financeNoVisibleWallets: 'Không có ví nào bạn được xem',
  financePartFailed: 'Không tải được một phần của trang này.',
  financeTotalWithoutHidden: 'Chưa gồm {count} số dư bị ẩn',
  financeTotalsFailed: 'Không tải được các khoản tổng.',
  financeTotalsWithoutCurrency:
    'Có {count} ví chưa có đơn vị tiền tệ nên không nằm trong các khoản tổng.',
  financeVisibleOnly: 'Chỉ gồm những giao dịch bạn được xem.',
  financeWalletLimited: 'Bạn chỉ xem được các giao dịch gần đây của ví này.',
} as const satisfies Record<keyof typeof enFinanceConnected, string>;
