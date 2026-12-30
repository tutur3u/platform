import type { enWorkspace } from '../en/workspace';

export const viWorkspace = {
  workspaceAllHidden:
    'Các không gian làm việc của bạn đã bị ẩn. Hiện lại một không gian để tiếp tục.',
  workspaceCreateCancel: 'Hủy',
  workspaceCreateDescription:
    'Tạo một không gian mới cho dự án, thói quen, tài chính và nhiều hơn nữa.',
  workspaceCreateLimitInfo: '{current} / {limit} không gian làm việc đã dùng',
  workspaceCreateNameHint: 'Tên không gian làm việc',
  workspaceCreateNew: 'Tạo mới',
  workspaceCreatePrompt: 'Tạo không gian làm việc đầu tiên để bắt đầu',
  workspaceCreateSubmit: 'Tạo không gian làm việc',
  workspaceCreateSuccess: 'Đã tạo không gian làm việc.',
  workspaceCreateSuccessAvatarWarning:
    'Đã tạo không gian làm việc, nhưng ảnh đại diện không tải lên được.',
  workspaceCreateTitle: 'Tạo không gian làm việc',
  workspaceCurrentBadge: 'Hiện tại',
  workspaceDefaultBadge: 'Mặc định',
  workspaceDefaultPickerTitle: 'Không gian mặc định',
  workspaceHiddenDescription:
    'Chỉ bạn thấy danh sách này. Ẩn không thay đổi tư cách thành viên hay thông báo.',
  workspaceHiddenEmpty: 'Không có không gian làm việc đã ẩn',
  workspaceHiddenLoadError:
    'Không thể tải tùy chọn hiển thị. Các lựa chọn ẩn đã lưu được giữ lại.',
  workspaceManageTitle: 'Quản lý không gian làm việc',
  workspaceVisibleTitle: 'Không gian làm việc đang hiện',
  workspaceHiddenCurrentToast:
    'Đã ẩn không gian làm việc và chuyển sang một không gian đang hiện khác.',
  workspaceHiddenLastToast:
    'Tất cả không gian làm việc đã bị ẩn. Hãy hiện một không gian để tiếp tục.',
  workspaceHiddenUpdateError:
    'Không thể lưu thay đổi. Hãy thử lại khi có kết nối.',
  workspaceHideAction: 'Ẩn',
  workspacePersonalBadge: 'Cá nhân',
  workspacePersonalSection: 'Cá nhân',
  workspacePickerClose: 'Đóng danh sách không gian làm việc',
  workspacePickerSearchHint: 'Tìm không gian làm việc',
  workspacePickerTitle: 'Không gian làm việc',
  workspaceRestoreAction: 'Hiện lại',
  workspaceSelectError: 'Không thể chuyển không gian làm việc',
  workspaceSystemBadge: 'Hệ thống',
  workspaceSystemSection: 'Nội bộ',
  workspaceTeamSection: 'Nhóm làm việc',
  workspacePickerCount: '{count, plural, other{{count} không gian làm việc}}',
  workspacePickerCreateDescription: 'Tạo không gian mới cho nhóm hoặc dự án',
  workspacePickerCurrentLabel: 'Không gian đang dùng',
  workspacePickerDefaultDescription:
    'Được mở đầu tiên khi bạn khởi động ứng dụng',
  workspacePickerEmptyMessage:
    'Các không gian bạn tạo hoặc được mời tham gia sẽ hiện ở đây.',
  workspacePickerNoResultsMessage:
    'Thử tên hoặc gói khác, hoặc xóa nội dung tìm kiếm.',
  workspacePickerRootSection: 'Không gian làm việc gốc',
  workspacePickerTeamBadge: 'Nhóm',
  workspacePickerTeamsSection: 'Nhóm',
} as const satisfies Record<keyof typeof enWorkspace, string>;
