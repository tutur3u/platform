import type { enShell } from '../en/shell';

export const viShell = {
  authAddAccount: 'Thêm tài khoản',
  authCurrentAccountBadge: 'Đang sử dụng',
  authCurrentAccountDescription:
    'Đây là tài khoản đang được sử dụng trên thiết bị này.',
  authCurrentAccountTitle: 'Tài khoản hiện tại',
  authLogOutCurrentConfirm:
    'Xóa tài khoản này khỏi thiết bị? Ứng dụng sẽ chuyển sang tài khoản đã lưu khác nếu phiên đăng nhập của tài khoản đó còn dùng được.',
  authLogOutCurrentFailed: 'Không thể đăng xuất tài khoản này.',
  authLogOutCurrentSuccess: 'Đã đăng xuất tài khoản hiện tại.',
  authManageAccountsDescription:
    'Thêm, xóa hoặc đăng xuất các tài khoản trên thiết bị này.',
  authManageAccountsEmpty:
    'Không còn tài khoản nào khác được lưu trên thiết bị này.',
  authRemoveAccount: 'Xóa tài khoản',
  authRemoveAccountConfirm:
    'Xóa {name} khỏi thiết bị này? Bạn sẽ cần đăng nhập lại.',
  authRemoveAccountFailed: 'Không thể xóa tài khoản này.',
  authRemoveAccountSuccess: 'Đã xóa tài khoản thành công.',
  authSavedAccountsDescription:
    'Quản lý các tài khoản được lưu trên thiết bị này mà không đổi tài khoản hiện tại.',
  authSavedAccountsTitle: 'Tài khoản đã lưu',
  authSignInAgain: 'Đăng nhập lại',
  financeActivityLabel: 'Hoạt động',
  financeCheckpointsTitle: 'Điểm kiểm tra ví',
  habitsActivityTitle: 'Hoạt động',
  navYou: 'Bạn',
  appearanceSidebarCollapsed: 'Thu gọn',
  appearanceSidebarExpanded: 'Mở rộng',
  appearanceSidebarHover: 'Mở rộng khi rê chuột',
  appearanceSidebarMinimal: 'Tối giản',
  appearanceSidebarOpen: 'Mở thanh bên',
  settingsMobileVersionsTitle: 'Phiên bản di động',
  settingsSwitchWorkspace: 'Chuyển không gian làm việc',
  settingsTheme: 'Giao diện',
  settingsWorkspaceSectionTitle: 'Không gian làm việc',
  taskSettingsTitle: 'Cài đặt công việc',
  accountCurrentPlan: 'Gói hiện tại',
  accountFreePlan: 'Miễn phí',
  accountFeedback: 'Phản hồi',
  authAccountsTitle: 'Tài khoản',
  authManageShort: 'Quản lý',
  authSessionExpired: 'Phiên đã hết hạn',
  authSwitchReloadNote:
    'Khi chuyển, ứng dụng tải lại theo tài khoản đó. Không có gì được mang sang.',
  shellSidebarResize: 'Đổi kích thước thanh bên',
} as const satisfies Record<keyof typeof enShell, string>;
