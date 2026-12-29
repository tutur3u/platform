import type { enUpdates } from '../en/updates';

export const viUpdates = {
  appUpdateChecking: 'Đang kiểm tra phiên bản ứng dụng...',
  appUpdateLater: 'Để sau',
  appUpdateNow: 'Cập nhật ngay',
  appUpdateRecommendedMessage:
    'Đã có phiên bản ứng dụng mới hơn. Hãy cập nhật để nhận các bản sửa lỗi và cải tiến mới nhất.',
  appUpdateRecommendedTitle: 'Có bản cập nhật mới',
  appUpdateRequiredMessage:
    'Phiên bản ứng dụng này không còn được hỗ trợ. Vui lòng cập nhật để tiếp tục sử dụng.',
  appUpdateRequiredTitle: 'Bắt buộc cập nhật',
  desktopUpdateCancel: 'Hủy lịch cập nhật',
  desktopUpdateCheck: 'Kiểm tra và tải bản cập nhật',
  desktopUpdateCheckFailed:
    'Không thể kiểm tra hoặc tải bản cập nhật. Hãy thử lại sau.',
  desktopUpdateChecking: 'Đang kiểm tra bản cập nhật…',
  desktopUpdateContinue: 'Tiếp tục mà không cài đặt',
  desktopUpdateCurrent: 'Bạn đang dùng phiên bản Tuturuuu mới nhất.',
  desktopUpdateDismiss: 'Ẩn thông báo cập nhật',
  desktopUpdateDownloading: 'Đang tải bản cập nhật…',
  desktopUpdateFailed:
    'Không thể cài đặt bản cập nhật. Bạn vẫn có thể dùng phiên bản hiện tại.',
  desktopUpdateInstall: 'Cài đặt và khởi động lại',
  desktopUpdateInstalling: 'Đang cài đặt bản cập nhật…',
  desktopUpdateManual: 'Tải xuống thủ công',
  desktopUpdateNextLaunch: 'Cài đặt vào lần mở tiếp theo',
  desktopUpdateOffline: 'Kết nối lại mạng để kiểm tra bản cập nhật.',
  desktopUpdatePermission: 'Hệ thống có thể yêu cầu cấp quyền.',
  desktopUpdateReady: 'Tuturuuu {version} đã sẵn sàng để cài đặt.',
  desktopUpdateSaveFailed: 'Không thể lưu tùy chọn cập nhật. Hãy thử lại.',
  desktopUpdateScheduled: 'Đã lên lịch cập nhật cho lần mở ứng dụng tiếp theo.',
  desktopUpdateUnsigned:
    'Bạn cần cài đặt thủ công các bản cập nhật Windows chưa ký.',
  desktopUpdateWindowsManual:
    'Windows không thể xác minh nhà phát hành. Hãy kiểm tra bản phát hành trước khi cài đặt thủ công.',
} as const satisfies Record<keyof typeof enUpdates, string>;
