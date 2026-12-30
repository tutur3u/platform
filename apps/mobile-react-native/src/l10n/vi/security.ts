import type { enSecurity } from '../en/security';

export const viSecurity = {
  appLockDelayDescription:
    'Chọn thời điểm yêu cầu mở khóa sau khi chuyển khỏi ứng dụng.',
  appLockLockedDescription:
    'Dùng sinh trắc học hoặc mật mã thiết bị trong lời nhắc của hệ thống để tiếp tục.',
  appLockLockedTitle: 'Tuturuuu đang bị khóa',
  appLockProtectedDevice: 'Được bảo vệ trên thiết bị này',
  appLockSettingsDescription:
    'Yêu cầu Face ID, vân tay hoặc mã PIN thiết bị trước khi dùng ứng dụng.',
  appLockSettingsDisabled: 'Tắt',
  appLockSettingsEnabled: 'Bật',
  appLockUnlockAction: 'Mở khóa',
  appLockUnlockReason: 'Mở khóa Tuturuuu.',
  appLockUnlockingAction: 'Đang mở khóa...',
  deviceMfaActionFailed: 'Không thể hoàn tất bước này',
  deviceMfaCancelled:
    'Xác minh thiết bị đã bị hủy. Hãy thử lại và xác nhận bằng Face ID, vân tay hoặc mật mã thiết bị.',
  deviceMfaClose: 'Đóng trình xác thực',
  deviceMfaCodeHint: 'Nhập mã này trên thiết bị khác. Mã thay đổi mỗi 30 giây.',
  deviceMfaCurrentDevice: 'Thiết bị này',
  deviceMfaDefaultName: 'Tuturuuu di động',
  deviceMfaDeny: 'Từ chối yêu cầu',
  deviceMfaDescription:
    'Dùng thiết bị này để xác minh đăng nhập, xem mã dùng một lần hoặc phê duyệt thiết bị khác.',
  deviceMfaEnroll: 'Đăng ký thiết bị này',
  deviceMfaEnrollWarning:
    'Giữ một trình xác thực khác để dự phòng. Sau khi đăng ký, bạn có thể cần đăng nhập lại trên các thiết bị khác. Khóa bí mật chỉ được lưu trong bộ nhớ bảo mật của thiết bị này.',
  deviceMfaExistingRequired:
    'Xác minh bằng trình xác thực hiện có khi đăng nhập tài khoản, rồi quay lại đây để hoàn tất thiết lập.',
  deviceMfaExpired: 'Yêu cầu đã hết hạn. Hãy bắt đầu lại trên thiết bị khác.',
  deviceMfaHideCode: 'Ẩn mã',
  deviceMfaLockHint:
    'Chỉ thiết bị đã đăng ký mới có thể phê duyệt đăng nhập. Mở khóa tại đây trước khi đăng ký thiết bị khác.',
  deviceMfaLockRecoveryHint:
    'Hãy đăng ký thêm một thiết bị tin cậy trước khi khóa. Nếu mất tất cả thiết bị tin cậy, bạn không thể mở khóa cài đặt này từ thiết bị mới.',
  deviceMfaLockTitle: 'Khóa đăng ký mới',
  deviceMfaLocked:
    'Đăng ký mới đã bị khóa. Mở cài đặt này trên một thiết bị tin cậy để mở khóa.',
  deviceMfaManage: 'Thiết lập xác thực',
  deviceMfaName: 'Tên thiết bị',
  deviceMfaNeedBackup:
    'Đăng ký thêm một thiết bị tin cậy trước khi khóa đăng ký mới.',
  deviceMfaNoRequests:
    'Không có yêu cầu đăng nhập. Hãy đăng nhập trên thiết bị khác.',
  deviceMfaNotNow: 'Để sau',
  deviceMfaNumberHint:
    'Nhập số gồm sáu chữ số hiển thị trên thiết bị bạn đang đăng nhập. Chỉ phê duyệt yêu cầu do bạn tạo.',
  deviceMfaOffline:
    'Không thể kết nối với Tuturuuu. Kiểm tra kết nối và thử lại.',
  deviceMfaPending: 'Chưa hoàn tất thiết lập',
  deviceMfaQrPaste: 'Nhập liên kết đăng nhập',
  deviceMfaQrPasteHint: 'Dán liên kết QR đăng nhập Tuturuuu từ thiết bị khác.',
  deviceMfaRateLimited:
    'Bạn đã thử quá nhiều lần. Hãy đợi một phút rồi thử lại.',
  deviceMfaReady: 'Thiết bị này đã được đăng ký',
  deviceMfaRemove: 'Gỡ trình xác thực này',
  deviceMfaRemoveDeviceHint:
    'Thiết bị này sẽ không thể phê duyệt đăng nhập hoặc tạo mã hợp lệ nữa.',
  deviceMfaRemoveHint:
    'Thiết bị này sẽ ngừng tạo mã hợp lệ. Hãy đảm bảo bạn còn phương thức đăng nhập khác.',
  deviceMfaRemoveTrusted: 'Xóa thiết bị tin cậy',
  deviceMfaSessionExpired:
    'Không thể xác minh phiên đăng nhập. Hãy đăng nhập lại trước khi thay đổi trình xác thực.',
  deviceMfaShowCode: 'Hiện mã xác minh',
  deviceMfaSuggestBody:
    'Phê duyệt đăng nhập bằng xác minh thiết bị và tạo mã cho thiết bị khác. Bạn có thể quản lý thiết bị tin cậy trong cài đặt bảo mật.',
  deviceMfaSuggestTitle: 'Dùng thiết bị này để xác thực?',
  deviceMfaTrustedTitle: 'Thiết bị xác thực tin cậy',
  deviceMfaUnavailable:
    'Đăng ký trình xác thực tạm thời không khả dụng. Hãy thử lại sau ít phút.',
  deviceMfaWorking: 'Đang kiểm tra bảo mật thiết bị…',
  deviceMfaNotRegisteredTitle: 'Thiết bị này chưa được đăng ký',
  deviceMfaTrustedSummary: '{count, plural, other{{count} thiết bị tin cậy}}',
  deviceMfaAddedOn: 'Đã thêm {date}',
  deviceMfaRegistrationSection: 'Đăng ký',
  deviceMfaBackupCalloutTitle: 'Giữ thêm một thiết bị tin cậy',
  deviceMfaRemoveConfirmTitle: 'Gỡ trình xác thực này?',
  deviceMfaRemoveTrustedNamed: 'Xóa {device}',
  deviceMfaRemoveTrustedConfirmTitle: 'Xóa {device}?',
  deviceMfaCodeChangesIn: '{seconds, plural, other{Đổi sau {seconds} giây}}',
  mfaApprovalApproveAction: 'Phê duyệt',
  mfaApprovalDialogDescription:
    'Xác nhận mã ghép đôi khớp với trang MFA trên web trước khi phê duyệt.',
  mfaApprovalFailed: 'Không thể phê duyệt yêu cầu MFA này.',
  mfaApprovalPairCodeLabel: 'Mã ghép đôi',
  mfaApprovalPendingDescription: 'Mã ghép đôi {pairCode} đang chờ phê duyệt.',
  mfaInvalidCode: 'Mã xác thực không hợp lệ. Vui lòng thử lại.',
  mfaTitle: 'Xác thực hai yếu tố',
  qrLoginApproveAction: 'Phê duyệt',
  qrLoginApproveDescription:
    'Phê duyệt đăng nhập QR từ {origin} bằng {userEmail}.',
  qrLoginApproveFailed: 'Không thể phê duyệt lần đăng nhập QR này.',
  qrLoginApproveTitle: 'Phê duyệt đăng nhập QR',
  qrLoginApprovedDescription:
    'Thiết bị còn lại hiện có thể hoàn tất đăng nhập.',
  qrLoginApprovedTitle: 'Đã phê duyệt đăng nhập QR',
  qrLoginCameraUnavailable: 'Máy ảnh không khả dụng.',
  qrLoginInvalidCode: 'Hướng máy ảnh vào mã QR đăng nhập Tuturuuu.',
  qrLoginLocalAuthFailed: 'Xác thực cục bộ đã bị hủy hoặc thất bại.',
  qrLoginLocalAuthReason: 'Phê duyệt đăng nhập QR Tuturuuu.',
  qrLoginMobileApproved: 'QR đã được phê duyệt. Đang đăng nhập...',
  qrLoginMobileDescription:
    'Mở Tuturuuu trên điện thoại đã đăng nhập và quét mã này.',
  qrLoginMobileExpired: 'Mã QR đã hết hạn. Hãy tạo mã mới.',
  qrLoginMobileLoading: 'Đang tạo mã QR...',
  qrLoginMobileRetry: 'Tạo mã QR mới',
  qrLoginMobileTitle: 'Đăng nhập bằng QR di động',
  qrLoginMobileWaiting: 'Đang chờ phê duyệt...',
  qrLoginRequiresAppLock: 'Bật khóa ứng dụng trước khi phê duyệt đăng nhập QR.',
  qrLoginScanAgain: 'Quét lại',
  qrLoginScannerDescription:
    'Quét mã QR hiển thị trên một màn hình đăng nhập Tuturuuu khác.',
  qrLoginScannerTitle: 'Quét QR đăng nhập',
  qrLoginSettingsDescription:
    'Quét mã QR trên màn hình đăng nhập khác và phê duyệt bằng khóa ứng dụng.',
  qrLoginSettingsDisabledDescription:
    'Bật khóa ứng dụng trước khi quét mã QR đăng nhập.',
  qrLoginApproveSite: 'Trang web',
  qrLoginApproveAccount: 'Tài khoản',
  securityConnect: 'Kết nối',
  securityConnectionsDescription:
    'Chọn cách đăng nhập. Giữ ít nhất một tài khoản đã kết nối.',
  securityConnectionsTitle: 'Tài khoản đã kết nối',
  securityConnectionsLoadFailedTitle: 'Không thể tải các tài khoản đã liên kết',
  securityCurrentSession: 'Phiên hiện tại',
  securityDisconnect: 'Ngắt kết nối',
  securityDisconnectDescription:
    'Bạn sẽ không thể đăng nhập bằng tài khoản đã kết nối này nữa.',
  securityRevokeDescription: 'Các thiết bị được chọn sẽ cần đăng nhập lại.',
  securityRevokeOthers: 'Đăng xuất các phiên khác',
  securityRevokeSession: 'Đăng xuất phiên này',
  securitySessionsDescription:
    'Xem các thiết bị đang đăng nhập. Đăng xuất phiên khác không làm đăng xuất thiết bị này.',
  securityUnknownDevice: 'Thiết bị không xác định',
  securitySessionsThisDevice: 'Thiết bị này',
  securitySessionsRecent: 'Hoạt động gần đây',
  securitySessionsOlder: 'Cũ hơn',
  securitySessionsNoOthersTitle: 'Không có phiên nào khác',
  securitySessionsNoOthersMessage: 'Chỉ thiết bị này đang đăng nhập.',
  securitySessionsLoadFailedTitle: 'Không thể tải các phiên',
  securitySessionsLoadFailedMessage: 'Kiểm tra kết nối rồi thử lại.',
  securitySessionsRefreshFailed:
    'Không thể làm mới các phiên và tài khoản đã liên kết.',
  securitySessionsActionFailed: 'Không thể hoàn tất thay đổi. Hãy thử lại.',
  securitySessionActiveNow: 'Đang hoạt động',
  securitySessionMinutesAgo: '{count, plural, other{{count} phút trước}}',
  securitySessionHoursAgo: '{count, plural, other{{count} giờ trước}}',
  securitySessionYesterday: 'Hôm qua',
  securitySessionDaysAgo: '{count, plural, other{{count} ngày trước}}',
  securitySessionWeeksAgo: '{count, plural, other{{count} tuần trước}}',
  securitySessionShowDetails: 'Hiện chi tiết',
  securitySessionHideDetails: 'Ẩn chi tiết',
  securitySessionLastActive: 'Hoạt động lần cuối',
  securitySessionSignedIn: 'Đăng nhập lúc',
  securitySessionIpAddress: 'Địa chỉ IP',
  securitySessionUserAgent: 'Chuỗi user agent',
  securitySessionSignOut: 'Đăng xuất',
  securitySessionSignOutNamed: 'Đăng xuất {device}',
  securitySessionSignOutConfirmTitle: 'Đăng xuất {device}?',
  securitySessionSignOutConfirmMessage: 'Thiết bị đó sẽ cần đăng nhập lại.',
  securitySessionSignedOut: 'Đã đăng xuất phiên',
  securitySessionsSignOutOthers: 'Đăng xuất tất cả phiên khác',
  securitySessionsSignOutOthersConfirmTitle: 'Đăng xuất tất cả phiên khác?',
  securitySessionsSignOutOthersConfirmMessage:
    'Mọi thiết bị và trình duyệt khác sẽ cần đăng nhập lại. Thiết bị này vẫn được giữ đăng nhập.',
  securitySessionsSignOutOthersAction: 'Đăng xuất tất cả phiên khác',
  securitySessionsSignedOutOthers: 'Đã đăng xuất các phiên khác',
  securitySessionsStaysSignedIn: 'Thiết bị này vẫn được giữ đăng nhập.',
  securitySessionClientOn: '{client} trên {platform}',
  securitySessionTuturuuuApp: 'Ứng dụng Tuturuuu',
  securitySessionDesktopApp: 'Ứng dụng máy tính',
  securitySessionWithContext: '{label} ({context})',
  securitySessionWithContextOrdinal: '{label} ({context}, #{ordinal})',
  securitySessionOrdinal: '{label} (#{ordinal})',
  securityConnectProvider: 'Kết nối {provider}',
  securityDisconnectNamed: 'Ngắt kết nối {provider}',
  settingsNoEmail: 'Không có email',
} as const satisfies Record<keyof typeof enSecurity, string>;
