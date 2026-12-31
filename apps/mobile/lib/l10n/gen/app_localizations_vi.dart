// dart format off
// coverage:ignore-file

// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Vietnamese (`vi`).
class AppLocalizationsVi extends AppLocalizations {
  AppLocalizationsVi([String locale = 'vi']) : super(locale);

  @override
  String mastermindAskedBy(String by) {
    return 'Từ $by';
  }

  @override
  String get mastermindUnrecognisedValue => 'Giá trị không được nhận diện';

  @override
  String get mastermindAskTruncated => 'Yêu cầu bị rút gọn; xem toàn văn trên máy Mac';

  @override
  String get mastermindReplyFailedShort => 'Chưa gửi · chạm để thử lại';

  @override
  String mastermindReplySendingOption(String option) {
    return 'Đang gửi “$option”';
  }

  @override
  String get mastermindReplyWriteOwn => 'Tự viết câu trả lời';

  @override
  String mastermindReplySendOption(String option) {
    return 'Gửi “$option”';
  }

  @override
  String mastermindAskedAt(String age, String time) {
    return 'Đã hỏi $age · $time';
  }

  @override
  String get mastermindReplyUndo => 'Hoàn tác';

  @override
  String get mastermindReplyNotSentReview => 'Không gửi được · mở để xem lại';

  @override
  String get mastermindAnswerExpand => 'Xem toàn bộ câu trả lời';

  @override
  String get mastermindAnswerCollapse => 'Thu gọn';

  @override
  String mastermindReplyQueuedAt(String time) {
    return 'Đã xếp hàng $time';
  }

  @override
  String get assistantNotAvailableOffline => 'Không khả dụng khi ngoại tuyến';

  @override
  String get assistantDownloadPhasePending => 'Đang chờ';

  @override
  String get assistantDownloadPhaseQueued => 'Trong hàng đợi';

  @override
  String get assistantDownloadPhaseTransferring => 'Đang tải xuống';

  @override
  String get assistantDownloadPhaseRetryWait => 'Chờ thử lại';

  @override
  String get assistantDownloadPhasePaused => 'Đã tạm dừng';

  @override
  String get assistantDownloadPhaseVerifying => 'Đang xác minh bản tải';

  @override
  String get adminAccountsActive => 'Đã cho phép truy cập';

  @override
  String get adminAccountsConfirmEmail => 'Nhập email tài khoản để xác nhận';

  @override
  String get adminAccountsDescription => 'Quản lý tài khoản Tuturuuu và bảo mật tài khoản.';

  @override
  String get adminAccountsDisableAccess => 'Vô hiệu hóa truy cập';

  @override
  String get adminAccountsDisabled => 'Đã vô hiệu hóa truy cập';

  @override
  String get adminAccountsDisplayName => 'Tên hiển thị';

  @override
  String get adminAccountsEditProfile => 'Chỉnh sửa hồ sơ';

  @override
  String get adminAccountsEmpty => 'Không tìm thấy tài khoản';

  @override
  String get adminAccountsEnableAccess => 'Cho phép truy cập';

  @override
  String get adminAccountsFailed => 'Không thể lưu thay đổi. Vui lòng thử lại.';

  @override
  String get adminAccountsMfaPolicyDescription => 'Bắt buộc xác thực hai bước sẽ yêu cầu xác minh lại. Khi không bắt buộc, các phương thức hiện có vẫn được giữ; hãy đặt lại riêng nếu muốn xóa.';

  @override
  String get adminAccountsMore => 'Tải thêm';

  @override
  String get adminAccountsNewPassword => 'Mật khẩu mới (12–72 ký tự)';

  @override
  String get adminAccountsOptionalMfa => 'Không bắt buộc xác thực hai bước';

  @override
  String get adminAccountsRequireMfa => 'Bắt buộc xác thực hai bước';

  @override
  String get adminAccountsResetMfa => 'Đặt lại trình xác thực';

  @override
  String get adminAccountsResetMfaDescription => 'Xóa tất cả yếu tố MFA và thiết bị xác thực tin cậy. Người dùng cần đăng ký lại trình xác thực.';

  @override
  String get adminAccountsResetPassword => 'Đặt lại mật khẩu';

  @override
  String get adminAccountsSave => 'Lưu thay đổi';

  @override
  String get adminAccountsSearch => 'Tìm tài khoản';

  @override
  String get adminAccountsTitle => 'Tài khoản nội bộ';

  @override
  String get adminAccountsUnavailable => 'Không thể tải tài khoản. Kiểm tra quyền quản trị rồi thử lại.';

  @override
  String get adminAccountsUsername => 'Tên người dùng';

  @override
  String get appLockDelay1Minute => 'Sau 1 phút';

  @override
  String get appLockDelay30Seconds => 'Sau 30 giây';

  @override
  String get appLockDelay5Minutes => 'Sau 5 phút';

  @override
  String get appLockDelayDescription => 'Chọn thời điểm yêu cầu mở khóa sau khi chuyển khỏi ứng dụng.';

  @override
  String get appLockDelayImmediately => 'Ngay lập tức';

  @override
  String get appLockDelayTitle => 'Khóa sau khi rời ứng dụng';

  @override
  String get appLockDisableReason => 'Xác thực để tắt khóa ứng dụng.';

  @override
  String get appLockEnableReason => 'Xác thực để bật khóa ứng dụng.';

  @override
  String get appLockLockedDescription => 'Dùng sinh trắc học hoặc mật mã thiết bị trong lời nhắc của hệ thống để tiếp tục.';

  @override
  String get appLockLockedTitle => 'Tuturuuu đang bị khóa';

  @override
  String get appLockProtectedDevice => 'Được bảo vệ trên thiết bị này';

  @override
  String get appLockSaveFailedDescription => 'Không lưu được cài đặt khóa ứng dụng trên thiết bị này. Hãy thử lại.';

  @override
  String get appLockSettingsDescription => 'Yêu cầu Face ID, vân tay hoặc mã PIN thiết bị trước khi dùng ứng dụng.';

  @override
  String get appLockSettingsDisabled => 'Tắt';

  @override
  String get appLockSettingsEnabled => 'Bật';

  @override
  String get appLockSettingsTitle => 'Khóa ứng dụng';

  @override
  String get appLockHubSubtitle => 'Face ID, vân tay hoặc mã PIN thiết bị';

  @override
  String get appLockUnavailableDescription => 'Xác thực cục bộ không khả dụng hoặc đã bị hủy.';

  @override
  String get appLockUnlockAction => 'Mở khóa';

  @override
  String get appLockUnlockReason => 'Mở khóa Tuturuuu.';

  @override
  String get appLockUnlockingAction => 'Đang mở khóa...';

  @override
  String get appTitle => 'Tuturuuu';

  @override
  String get appUpdateChecking => 'Đang kiểm tra phiên bản ứng dụng...';

  @override
  String get appUpdateLater => 'Để sau';

  @override
  String get appUpdateNow => 'Cập nhật ngay';

  @override
  String get appUpdateRecommendedMessage => 'Đã có phiên bản ứng dụng mới hơn. Hãy cập nhật để nhận các bản sửa lỗi và cải tiến mới nhất.';

  @override
  String get appUpdateRecommendedTitle => 'Có bản cập nhật mới';

  @override
  String get appUpdateRequiredMessage => 'Phiên bản ứng dụng này không còn được hỗ trợ. Vui lòng cập nhật để tiếp tục sử dụng.';

  @override
  String get appUpdateRequiredTitle => 'Bắt buộc cập nhật';

  @override
  String get appsAddPin => 'Ghim thêm';

  @override
  String get appsCategoryWork => 'Công việc';

  @override
  String get appsCategoryMoney => 'Tài chính';

  @override
  String get appsCategoryCommunication => 'Liên lạc';

  @override
  String get appsCategoryLearning => 'Học tập';

  @override
  String get appsCategoryTools => 'Công cụ';

  @override
  String get appsPinnedSection => 'Đã ghim';

  @override
  String get appsRecentSection => 'Gần đây';

  @override
  String appsPin(String app) {
    return 'Ghim $app';
  }

  @override
  String appsUnpin(String app) {
    return 'Bỏ ghim $app';
  }

  @override
  String get appsCustomize => 'Tùy chỉnh ứng dụng';

  @override
  String get appsHiddenSection => 'Ứng dụng đã ẩn';

  @override
  String get appsHide => 'Ẩn ứng dụng';

  @override
  String get appsHideConfirmDescription => 'Ứng dụng sẽ chuyển xuống dưới các ứng dụng đang hiện. Bạn có thể hiện lại bất cứ lúc nào.';

  @override
  String get appsHideConfirmTitle => 'Ẩn ứng dụng này?';

  @override
  String get appsHubAllApps => 'Tất cả ứng dụng';

  @override
  String get appsHubCalendarDescription => 'Xem lịch làm việc, sự kiện sắp tới và các chế độ xem lịch.';

  @override
  String get appsHubChatDescription => 'Tập trung trò chuyện nhóm, tin nhắn trực tiếp, tệp và chat AI tại một nơi.';

  @override
  String get appsHubCmsDescription => 'Quản lý bộ sưu tập CMS, mục nội dung, hàng đợi và xuất bản.';

  @override
  String get appsHubCrmDescription => 'Quản lý khách hàng, phản hồi, nhập dữ liệu và nhật ký tại một nơi.';

  @override
  String get appsHubDocumentsDescription => 'Chỉnh sửa và chia sẻ tài liệu hoặc lưu ghi chú riêng tư.';

  @override
  String get appsHubDriveDescription => 'Duyệt tệp, thư mục, tải lên và liên kết chia sẻ an toàn của workspace.';

  @override
  String get appsHubEducationDescription => 'Quản lý khóa học, ngân hàng câu hỏi, flashcard và lượt làm bài.';

  @override
  String get appsHubEmpty => 'Không tìm thấy ứng dụng';

  @override
  String get appsHubFeatured => 'Nổi bật';

  @override
  String get appsHubFinanceDescription => 'Quản lý ví, danh mục, thẻ và lịch sử giao dịch.';

  @override
  String get appsHubHabitsDescription => 'Theo dõi thói quen chung, chuỗi ngày và tiến độ lặp lại.';

  @override
  String get appsHubHeroSubtitle => 'Chọn một công cụ để mở.';

  @override
  String get appsHubHeroTitle => 'Công cụ không gian làm việc';

  @override
  String get appsHubInventoryDescription => 'Quản lý sản phẩm, tồn kho, bán hàng và vận hành quầy tại một nơi.';

  @override
  String get appsHubMailDescription => 'Đọc và gửi email, quản lý thư nháp và sắp xếp hộp thư đến.';

  @override
  String get appsHubMastermindDescription => 'Trạng thái đội máy, quyết định, bản phát hành và mức sử dụng từ Mastermind.';

  @override
  String get appsHubMeetDescription => 'Lên lịch họp, xem lịch trình và theo dõi bản ghi.';

  @override
  String get appsHubMoreTools => 'Công cụ khác';

  @override
  String get appsHubNotesDescription => 'Ghi lại ý tưởng và liên kết với công việc.';

  @override
  String get appsHubNotificationsDescription => 'Xem hộp thư thông báo, cảnh báo và các cập nhật đã lưu trữ.';

  @override
  String get appsHubOpenApp => 'Mở';

  @override
  String get appsHubQuickAccess => 'Truy cập nhanh';

  @override
  String get appsHubSearchHint => 'Tìm kiếm ứng dụng';

  @override
  String get appsHubSearchResults => 'Kết quả tìm kiếm';

  @override
  String get appsHubSettingsDescription => 'Điều chỉnh cài đặt ứng dụng, không gian làm việc và cá nhân.';

  @override
  String get appsHubTasksDescription => 'Theo dõi việc được giao, bảng việc, ước lượng và kế hoạch portfolio.';

  @override
  String get appsHubTimerDescription => 'Theo dõi phiên, xem thống kê và xử lý yêu cầu chấm công.';

  @override
  String get appsNoMatches => 'Không có ứng dụng phù hợp';

  @override
  String get appsPinSaveFailed => 'Không thể lưu ứng dụng đã ghim. Hãy thử lại.';

  @override
  String get appsReorder => 'Kéo để sắp xếp';

  @override
  String get appsShow => 'Hiện ứng dụng';

  @override
  String get appsShowBottomTab => 'Hiện Ứng dụng trên thanh điều hướng dưới';

  @override
  String get appsUnavailableWithCurrentAccess => 'Không khả dụng với quyền truy cập hiện tại';

  @override
  String get assistantActionsTitle => 'Thao tác';

  @override
  String get assistantActiveLabel => 'đang hoạt động';

  @override
  String get assistantConversationsTitle => 'Cuộc trò chuyện';

  @override
  String get assistantConversationsThisWeek => 'Tuần này';

  @override
  String get assistantConversationsEarlier => 'Trước đó';

  @override
  String get assistantConversationNoPreview => 'Không có nội dung xem trước';

  @override
  String assistantAskName(String name) {
    return 'Hỏi $name';
  }

  @override
  String get assistantConversationsLoadFailed => 'Không thể tải cuộc trò chuyện';

  @override
  String assistantReplying(String name) {
    return '$name đang trả lời';
  }

  @override
  String get assistantArchiveConversationTitle => 'Lưu trữ cuộc trò chuyện?';

  @override
  String get assistantArchiveConversationFailed => 'Không thể lưu trữ cuộc trò chuyện này.';

  @override
  String get assistantArchiveConversationDescription => 'Cuộc trò chuyện này sẽ được chuyển khỏi danh sách đang hoạt động.';

  @override
  String get assistantArchiveConversation => 'Lưu trữ';

  @override
  String get assistantAskPlaceholder => 'Hỏi Mira bất cứ điều gì...';

  @override
  String get assistantAttachCaptureAction => 'Chụp và ghi âm';

  @override
  String get assistantAttachFilesAction => 'Thêm đính kèm';

  @override
  String get assistantAttachFilesSource => 'Tệp';

  @override
  String get assistantAttachGalleryMediaAction => 'Thư viện ảnh và video';

  @override
  String get assistantAttachmentClearAction => 'Xoá đính kèm';

  @override
  String get assistantAttachmentFailedShort => 'Tải lên thất bại';

  @override
  String get assistantAttachmentSheetTitle => 'Đính kèm';

  @override
  String get assistantAttachmentUploadFailed => 'Không tải được tệp đính kèm. Hãy xóa tệp và thử lại trước khi gửi.';

  @override
  String get assistantAttachmentFailureForbidden => 'Cuộc trò chuyện này không nhận tệp đính kèm. Hãy xóa tệp hoặc bắt đầu cuộc trò chuyện mới.';

  @override
  String get assistantAttachmentFailureNetwork => 'Tải lên bị gián đoạn. Kiểm tra kết nối rồi nhấn Thử lại.';

  @override
  String get assistantAttachmentFailureNewChatRequired => 'Hãy bắt đầu cuộc trò chuyện mới trước, rồi đính kèm lại tệp.';

  @override
  String get assistantAttachmentFailureServer => 'Tải lên chưa hoàn tất. Nhấn Thử lại.';

  @override
  String get assistantAttachmentFailureTooLarge => 'Tệp lớn hơn 32 MB. Hãy xóa tệp hoặc đính kèm tệp nhỏ hơn.';

  @override
  String get assistantAttachmentFailureUnsupported => 'Không hỗ trợ loại tệp này. Hãy xóa tệp để gửi.';

  @override
  String assistantAttachmentNotSentMany(int count) {
    return '$count tệp đính kèm chưa tải lên. Thử lại hoặc xóa chúng để gửi.';
  }

  @override
  String assistantAttachmentNotSentOne(String name, String reason) {
    return '$name chưa tải lên. $reason';
  }

  @override
  String get assistantAttachmentPreparing => 'Đang chuẩn bị';

  @override
  String get assistantAttachmentRetry => 'Thử lại';

  @override
  String assistantAttachmentUploadingPercent(int percent) {
    return '$percent%';
  }

  @override
  String get assistantAttachmentUploadPending => 'Hãy đợi tải tệp lên xong rồi gửi.';

  @override
  String get assistantAudioUnavailable => 'Âm thanh bị gián đoạn. Hãy kết nối lại để tiếp tục cuộc trò chuyện.';

  @override
  String get assistantCalendarLabel => 'Lịch';

  @override
  String get assistantCancelAction => 'Huỷ';

  @override
  String get assistantCaptureAudio => 'Ghi âm';

  @override
  String get assistantCapturePhoto => 'Chụp ảnh';

  @override
  String get assistantCaptureVideo => 'Quay video';

  @override
  String get assistantCloseComposer => 'Đóng ô nhập';

  @override
  String get assistantCollapseNavigation => 'Ẩn điều hướng';

  @override
  String get assistantComingSoon => 'Sắp ra mắt';

  @override
  String get assistantComposerMessage => 'Tin nhắn';

  @override
  String get assistantComposerTools => 'Công cụ soạn tin';

  @override
  String get assistantContextUpdatedLabel => 'Đã cập nhật ngữ cảnh không gian làm việc';

  @override
  String get assistantConversationTitle => 'Cuộc trò chuyện';

  @override
  String get assistantCopiedMessageAction => 'Đã sao chép';

  @override
  String get assistantCopyMessageAction => 'Sao chép tin nhắn';

  @override
  String assistantCreditsSummary(int remaining, String tier) {
    return 'Còn $remaining • $tier';
  }

  @override
  String get assistantCreditsTitle => 'Tín dụng';

  @override
  String get assistantCreditsUnavailable => 'Chưa thể tải nguồn tín dụng của bạn. Vui lòng thử lại.';

  @override
  String get assistantDoneTodayLabel => 'hoàn thành hôm nay';

  @override
  String get assistantDownloadAdmissionFailure => 'Nhà cung cấp yêu cầu chấp thuận tài khoản hoặc giấy phép. Mở nguồn trong trình duyệt, chấp nhận điều khoản rồi nhập đúng tệp mô hình.';

  @override
  String get assistantDownloadBackgroundNotice => 'Tải xuống tiếp tục khi bạn rời Cài đặt. Tải chỉ qua Wi-Fi sẽ chờ Wi-Fi. Hệ thống quyết định thời gian chạy nền; buộc đóng có thể làm gián đoạn. Mở lại Cài đặt để tiếp tục.';

  @override
  String get assistantDownloadNetworkFailure => 'Tải từ nhà cung cấp bị gián đoạn. Thử lại khi có mạng hoặc nhập đúng tệp đã công bố.';

  @override
  String get assistantDownloadPause => 'Tạm dừng tải';

  @override
  String get assistantDownloadResume => 'Tiếp tục tải';

  @override
  String get assistantDownloadStorageFailure => 'Không thể lưu mô hình. Giải phóng bộ nhớ thiết bị rồi thử lại. Mô hình hiện có được giữ nguyên.';

  @override
  String get assistantEditableLabel => 'Có thể chỉnh sửa';

  @override
  String assistantEmptyGreeting(String name) {
    return 'Xin chào, mình là $name';
  }

  @override
  String get assistantEnterFullscreenAction => 'Vào toàn màn hình';

  @override
  String get assistantExitFullscreenAction => 'Thoát toàn màn hình';

  @override
  String get assistantExpandNavigation => 'Hiện điều hướng';

  @override
  String get assistantExportChat => 'Xuất đoạn chat';

  @override
  String get assistantExportShareText => 'Xuất đoạn chat Mira';

  @override
  String get assistantGalleryPickError => 'Không thể mở thư viện ảnh. Vui lòng thử lại.';

  @override
  String get assistantHideBottomNavLabel => 'Ẩn thanh điều hướng dưới';

  @override
  String get assistantHistoryEmpty => 'Chưa có đoạn chat nào. Hãy bắt đầu cuộc trò chuyện mới.';

  @override
  String get assistantHistoryTitle => 'Đoạn chat gần đây';

  @override
  String get assistantImmersiveLabel => 'Tập trung';

  @override
  String get assistantInputLabel => 'Đầu vào';

  @override
  String get assistantKeepLiveBrowsingDescription => 'Mira tiếp tục lắng nghe khi bạn duyệt ứng dụng và có thể biết mục đang mở để tìm tác vụ liên quan. Live kết thúc khi bạn tắt tùy chọn hoặc rời ứng dụng.';

  @override
  String get assistantKeepLiveBrowsingTitle => 'Giữ Live khi duyệt ứng dụng';

  @override
  String assistantLiveAccessSummary(String workspace, String source) {
    return '$workspace • $source';
  }

  @override
  String assistantLiveAccessUsingPersonal(String tier) {
    return 'Đang dùng gói cá nhân $tier';
  }

  @override
  String assistantLiveAccessUsingWorkspace(String tier) {
    return 'Đang dùng gói không gian làm việc $tier';
  }

  @override
  String get assistantLiveCallAgain => 'Gọi lại';

  @override
  String get assistantLiveViewTranscript => 'Xem bản ghi';

  @override
  String get assistantLiveCallEnded => 'Cuộc gọi đã kết thúc';

  @override
  String assistantLiveCallAssistant(String assistantName) {
    return 'Gọi $assistantName';
  }

  @override
  String assistantLiveCallingAssistant(String assistantName) {
    return 'Đang gọi $assistantName';
  }

  @override
  String get assistantLiveCameraPreview => 'Camera trực tiếp';

  @override
  String get assistantLiveCallCamera => 'Camera';

  @override
  String get assistantLiveCallCaptions => 'Phụ đề';

  @override
  String get assistantLiveCallCaptionsEmpty => 'Phụ đề sẽ hiện ở đây khi bạn nói.';

  @override
  String get assistantLiveCallClose => 'Đóng';

  @override
  String get assistantLiveCallConnected => 'Đã kết nối';

  @override
  String get assistantLiveCallConnecting => 'Đang kết nối…';

  @override
  String get assistantLiveCallDuration => 'Thời lượng cuộc gọi';

  @override
  String get assistantLiveCallEnd => 'Kết thúc';

  @override
  String assistantLiveCallEndedWithDuration(String duration) {
    return 'Đã kết thúc · $duration';
  }

  @override
  String get assistantLiveCallFailed => 'Không thể kết nối';

  @override
  String get assistantLiveCallKeyboard => 'Bàn phím';

  @override
  String get assistantLiveCallMinimize => 'Thu nhỏ';

  @override
  String get assistantLiveCallMute => 'Tắt tiếng';

  @override
  String get assistantLiveCallMuted => 'Đã tắt tiếng';

  @override
  String get assistantLiveCallReconnecting => 'Đang kết nối lại…';

  @override
  String get assistantLiveCallRetry => 'Thử lại';

  @override
  String get assistantLiveCallReturn => 'Quay lại cuộc gọi';

  @override
  String get assistantLiveCallYou => 'Bạn';

  @override
  String get assistantLiveCancelCall => 'Hủy cuộc gọi';

  @override
  String get assistantLiveConnect => 'Bắt đầu phiên trực tiếp';

  @override
  String get assistantLiveDescriptionConnecting => 'Đang kết nối cuộc trò chuyện trực tiếp.';

  @override
  String get assistantLiveDescriptionError => 'Phiên trực tiếp gặp lỗi. Hãy thử lại hoặc bắt đầu phiên mới.';

  @override
  String get assistantLiveDescriptionIdle => 'Nhấn micrô để bắt đầu nói. Cuộc trò chuyện của bạn được giữ tại đây.';

  @override
  String get assistantLiveDescriptionListening => 'Micro đang hoạt động. Mira sẽ tiếp tục lắng nghe âm thanh mới.';

  @override
  String get assistantLiveDescriptionPreparing => 'Đang chuẩn bị cuộc trò chuyện trực tiếp của bạn.';

  @override
  String get assistantLiveDescriptionReady => 'Văn bản và âm thanh trực tiếp đã sẵn sàng. Hãy gõ, nói hoặc chia sẻ camera.';

  @override
  String get assistantLiveDescriptionReconnecting => 'Đang kết nối lại cuộc trò chuyện. Bản ghi của bạn vẫn ở đây.';

  @override
  String get assistantLiveDisconnect => 'Kết thúc phiên trực tiếp';

  @override
  String get assistantLiveDraftAssistant => 'Mira đang trả lời';

  @override
  String get assistantLiveDraftUser => 'Bạn đang nói';

  @override
  String get assistantLiveHideCamera => 'Ẩn camera';

  @override
  String get assistantLiveInfoAccessHeading => 'Quyền truy cập hiện tại';

  @override
  String get assistantLiveInfoDismiss => 'Đã hiểu';

  @override
  String get assistantLiveInfoTitle => 'Thông tin Live';

  @override
  String get assistantLiveInsightsTitle => 'Thông tin nhanh trực tiếp';

  @override
  String get assistantLiveListen => 'Bật micro';

  @override
  String get assistantLiveModelBadge => 'Gemini 3.8 Live';

  @override
  String get assistantLiveMute => 'Tắt micro';

  @override
  String get assistantLiveNoMessagesBody => 'Dùng giọng nói, văn bản hoặc tệp đính kèm để bắt đầu. Mọi thứ từ phiên trực tiếp sẽ được đồng bộ lại vào luồng chat này.';

  @override
  String get assistantLiveNoMessagesTitle => 'Trợ lý trực tiếp đã sẵn sàng';

  @override
  String get assistantLiveOpenMode => 'Mở chế độ trực tiếp';

  @override
  String get assistantLivePermissionDenied => 'Camera hoặc micro đang bị chặn. Hãy cấp quyền để dùng đầy đủ chế độ trực tiếp.';

  @override
  String assistantLiveReconnectBanner(String timeLeft) {
    return 'Phát hiện phiên đang xoay vòng. Đang kết nối lại với khoảng $timeLeft còn lại.';
  }

  @override
  String get assistantLiveReconnectExhausted => 'Kết nối liên tục bị gián đoạn. Hãy kiểm tra mạng rồi thử lại phiên trực tiếp.';

  @override
  String get assistantLiveRetryAction => 'Thử lại phiên trực tiếp';

  @override
  String get assistantLiveReturnToChat => 'Quay lại chat';

  @override
  String get assistantLiveScreenActive => 'Bạn đang chia sẻ màn hình với Live';

  @override
  String get assistantLiveScreenConnectionRequired => 'Kết nối với Live trước khi chia sẻ màn hình.';

  @override
  String get assistantLiveScreenMicrophoneRequired => 'Bật micrô trước khi chia sẻ màn hình. Live cần phiên thoại để tiếp tục khi bạn chuyển ứng dụng.';

  @override
  String get assistantLiveScreenPending => 'Đang chờ quyền chia sẻ màn hình';

  @override
  String get assistantLiveScreenPrivacy => 'Nội dung hiển thị trên màn hình có thể được chia sẻ với Live. Hãy ẩn thông tin riêng tư trước khi tiếp tục.';

  @override
  String get assistantLiveScreenStopped => 'Đã kết thúc chia sẻ màn hình.';

  @override
  String get assistantLiveScreenUnavailable => 'Không thể bắt đầu chia sẻ màn hình. Vui lòng thử lại.';

  @override
  String get assistantLiveSettingSaveError => 'Không thể lưu cài đặt Live. Vui lòng thử lại.';

  @override
  String get assistantLiveShareScreen => 'Chia sẻ màn hình';

  @override
  String get assistantLiveShowCamera => 'Hiện camera';

  @override
  String get assistantLiveStageAssistantReady => 'Đang chờ phản hồi tiếp theo';

  @override
  String get assistantLiveStageAssistantSpeaking => 'Đang phát phản hồi bằng giọng nói';

  @override
  String get assistantLiveStageYouListening => 'Micro của bạn đang hoạt động';

  @override
  String get assistantLiveStageYouMuted => 'Chạm vào micro để nói tiếp';

  @override
  String get assistantLiveStartTalking => 'Bắt đầu nói';

  @override
  String get assistantLiveStartupAudio => 'Khởi tạo âm thanh';

  @override
  String assistantLiveStartupDuration(int milliseconds) {
    return '$milliseconds ms';
  }

  @override
  String get assistantLiveStartupHistory => 'Lịch sử hội thoại';

  @override
  String get assistantLiveStartupNote => 'Thời gian từng bước chỉ ở trên thiết bị này. Lịch sử và âm thanh chạy đồng thời; tổng các bước không bằng tổng thời gian. Lần kết nối thất bại có thể chỉ ghi một số bước.';

  @override
  String get assistantLiveStartupReady => 'Nhà cung cấp sẵn sàng';

  @override
  String get assistantLiveStartupSocket => 'Kết nối nhà cung cấp';

  @override
  String get assistantLiveStartupTitle => 'Lần kết nối gần nhất';

  @override
  String get assistantLiveStartupToken => 'Xác thực phiên';

  @override
  String get assistantLiveStartupTotal => 'Tổng thời gian';

  @override
  String get assistantLiveStatusAvailable => 'Sẵn sàng';

  @override
  String get assistantLiveStatusConnecting => 'Đang kết nối';

  @override
  String get assistantLiveStatusDisconnected => 'Chưa kết nối';

  @override
  String get assistantLiveStatusError => 'Cần xử lý';

  @override
  String get assistantLiveStatusPreparing => 'Đang chuẩn bị';

  @override
  String get assistantLiveStatusReady => 'Trực tiếp';

  @override
  String get assistantLiveStatusReconnecting => 'Đang kết nối lại';

  @override
  String get assistantLiveStatusSyncing => 'Đang đồng bộ';

  @override
  String get assistantLiveStatusUnavailable => 'Chưa khả dụng';

  @override
  String get assistantLiveStopScreen => 'Dừng chia sẻ';

  @override
  String get assistantLiveSubtitle => 'Gemini 3.1 Flash Live với giọng nói, camera, tệp đính kèm và lịch sử chat thống nhất.';

  @override
  String get assistantLiveTierRequired => 'Giọng nói trực tiếp chỉ có từ gói PLUS trở lên.';

  @override
  String get assistantLiveTitle => 'Mira';

  @override
  String get assistantLiveTranscriptPending => 'Các thay đổi trong bản ghi chưa được đồng bộ.';

  @override
  String get assistantLiveTypeMessage => 'Gõ';

  @override
  String assistantLiveWorkspaceTierLabel(String tier) {
    return 'Gói không gian làm việc $tier';
  }

  @override
  String get assistantLocalBudget => 'Vượt giới hạn lưu trữ mô hình. Hãy xóa một mô hình trước khi cài mô hình khác.';

  @override
  String get assistantLocalBudgetDescription => 'Các mô hình dùng chung giới hạn lưu trữ 1 GiB. Khi thay thế, tạm thời cần lưu cả hai tệp.';

  @override
  String get assistantLocalBusy => 'Một thao tác mô hình khác đang chạy trên thiết bị này.';

  @override
  String get assistantLocalDownload => 'Tải xuống';

  @override
  String get assistantLocalDownloadSource => 'Lấy mô hình từ nhà phát hành';

  @override
  String get assistantLocalEngineError => 'Suy luận trên thiết bị không thành công. Hãy chọn lại mô hình để nạp lại. Lời nhắc của bạn không được gửi từ xa.';

  @override
  String get assistantLocalHardware => 'Suy luận trên thiết bị yêu cầu thiết bị được hỗ trợ với ít nhất 4 GiB RAM. Android yêu cầu arm64 và Android 11 (API 30) trở lên. Bộ nhớ khả dụng và việc tải bộ thực thi vẫn quyết định trạng thái sẵn sàng.';

  @override
  String get assistantLocalHeaderIssue => 'Cần kiểm tra';

  @override
  String get assistantLocalHeaderPreparing => 'Đang chuẩn bị';

  @override
  String get assistantLocalHeaderReady => 'Trên thiết bị';

  @override
  String get assistantLocalHelp => 'Văn bản cục bộ được giữ trên thiết bị. Giọng nói Live, tệp đính kèm và công cụ không gian làm việc dùng chế độ từ xa.';

  @override
  String get assistantLocalHistoryNotice => 'Mỗi mô hình và không gian làm việc có một hội thoại trên thiết bị. Tối đa 32 tin nhắn được giữ lại, tùy việc dọn bộ nhớ đệm mã hóa.';

  @override
  String get assistantLocalImport => 'Nhập tệp có giấy phép';

  @override
  String get assistantLocalInputError => 'Lời nhắc cục bộ được giới hạn ở 6.000 ký tự.';

  @override
  String get assistantLocalIntegrity => 'Tệp này không khớp với mô hình đã xác minh. Hãy lấy đúng phiên bản được phát hành.';

  @override
  String get assistantLocalLicense => 'Giấy phép';

  @override
  String get assistantLocalLoading => 'Đang chuẩn bị mô hình trên thiết bị';

  @override
  String get assistantLocalInvalidFormat => 'Tệp này không phải mô hình LiteRT-LM hợp lệ. Hãy xóa và tải xuống hoặc nhập lại mô hình trong danh sách. Lời nhắc của bạn chưa được gửi lên máy chủ.';

  @override
  String get assistantLocalIncompatibleVersion => 'Mô hình này dùng định dạng LiteRT-LM mà ứng dụng chưa hỗ trợ. Hãy cập nhật ứng dụng hoặc chọn mô hình tương thích trong danh sách. Lời nhắc của bạn chưa được gửi lên máy chủ.';

  @override
  String get assistantLocalRuntimeUnavailable => 'Bộ thực thi trên thiết bị không khả dụng trên thiết bị hoặc bản cài đặt này. Hãy cập nhật hoặc cài lại ứng dụng trên thiết bị được hỗ trợ, rồi chọn lại mô hình. Lời nhắc của bạn chưa được gửi lên máy chủ.';

  @override
  String get assistantLocalMissing => 'Mô hình cục bộ đã chọn không khả dụng. Hãy tải mô hình hoặc chủ động chọn chế độ từ xa.';

  @override
  String assistantLocalMode(String model) {
    return 'Trên thiết bị: $model';
  }

  @override
  String get assistantLocalModeAction => 'Cài đặt mô hình trên thiết bị';

  @override
  String get assistantLocalModeSwitch => 'Lịch sử cục bộ và từ xa được giữ riêng. Bản nháp đang nhập được giữ trong ô soạn thảo.';

  @override
  String get assistantLocalNotDownloaded => 'Chưa tải xuống';

  @override
  String get assistantLocalRemote => 'Mô hình từ xa';

  @override
  String get assistantLocalRemoteHint => 'Dùng nhà cung cấp trực tuyến. Hội thoại cục bộ không được tải lên.';

  @override
  String get assistantLocalRemove => 'Xóa tệp mô hình';

  @override
  String get assistantLocalSelected => 'Đã chọn cho Mira';

  @override
  String get assistantLocalSelectionUnknown => 'Mô hình cục bộ đã chọn không còn trong danh mục. Hãy chọn mô hình khác hoặc chủ động chọn chế độ từ xa.';

  @override
  String assistantLocalSize(int size) {
    return '$size MiB';
  }

  @override
  String get assistantLocalSourceEmpty => 'Tải một mô hình bên dưới';

  @override
  String get assistantLocalStop => 'Dừng tạo phản hồi cục bộ';

  @override
  String get assistantLocalStorageError => 'Không thể lưu lịch sử hoặc chế độ cục bộ. Hội thoại của bạn không được tải lên.';

  @override
  String get assistantLocalTextOnly => 'Chế độ cục bộ chỉ hỗ trợ văn bản';

  @override
  String get assistantLocalTitle => 'Mô hình trên thiết bị';

  @override
  String get assistantLocalUnavailable => 'Không thể chuẩn bị mô hình cục bộ. Hãy kiểm tra bộ nhớ lưu trữ và thử lại.';

  @override
  String get assistantLocalUnsupported => 'Suy luận trên thiết bị không khả dụng cho thiết bị này.';

  @override
  String get assistantLocalUse => 'Dùng trên thiết bị này';

  @override
  String get assistantLocalVerified => 'Tệp tải đã xác minh';

  @override
  String get assistantMediaPreviewError => 'Không mở được nội dung này. Vui lòng thử lại.';

  @override
  String get assistantMermaidDiagramLabel => 'Sơ đồ';

  @override
  String get assistantMermaidRenderError => 'Không thể hiển thị sơ đồ Mermaid này.';

  @override
  String get assistantMermaidZoomHint => 'Chụm hoặc dùng các nút thu phóng để xem kỹ sơ đồ ở chế độ toàn màn hình.';

  @override
  String get assistantMermaidZoomIn => 'Phóng to';

  @override
  String get assistantMermaidZoomOut => 'Thu nhỏ';

  @override
  String get assistantMermaidZoomReset => 'Đặt lại thu phóng';

  @override
  String get assistantMessageDelivered => 'Đã gửi';

  @override
  String get assistantMessageRead => 'Đã đọc';

  @override
  String get assistantMessageActionsTitle => 'Thao tác tin nhắn';

  @override
  String get assistantMicrophoneUnavailable => 'Không thể sử dụng micrô. Hãy kiểm tra quyền truy cập hoặc kết nối lại tai nghe rồi thử lại.';

  @override
  String get assistantModeFast => 'Nhanh';

  @override
  String get assistantModeThinking => 'Suy nghĩ';

  @override
  String get assistantResponseModeLabel => 'Chế độ phản hồi';

  @override
  String get assistantModelAll => 'Tất cả';

  @override
  String get assistantModelEmpty => 'Không có mô hình phù hợp';

  @override
  String get assistantModelFavorite => 'Thêm vào yêu thích';

  @override
  String get assistantModelFavorites => 'Yêu thích';

  @override
  String get assistantModelFavoritesError => 'Không thể đồng bộ yêu thích. Hãy thử lại.';

  @override
  String get assistantModelHideLocked => 'Ẩn mô hình không khả dụng';

  @override
  String get assistantModelInputCost => 'Đầu vào';

  @override
  String get assistantModelLabel => 'Mô hình';

  @override
  String get assistantModelOutputCost => 'Đầu ra';

  @override
  String get assistantModelSourceTitle => 'Nguồn mô hình';

  @override
  String get assistantModelUnfavorite => 'Bỏ khỏi yêu thích';

  @override
  String get assistantNewConversation => 'Cuộc trò chuyện mới';

  @override
  String get assistantOutputLabel => 'Đầu ra';

  @override
  String get assistantPersonalCredits => 'Tín dụng cá nhân';

  @override
  String get assistantPersonalWorkspace => 'Cá nhân';

  @override
  String get assistantPhotoAttachment => 'Ảnh';

  @override
  String get assistantPreferencesUpdatedLabel => 'Đã cập nhật tuỳ chọn trợ lý';

  @override
  String get assistantQueuedPrefix => 'Đang xếp hàng:';

  @override
  String get assistantQuickLabelCalendar => 'Lịch hôm nay';

  @override
  String get assistantQuickLabelExpense => 'Ghi chi tiêu';

  @override
  String get assistantQuickLabelFocus => 'Khối tập trung';

  @override
  String get assistantQuickLabelTasks => 'Việc khẩn cấp';

  @override
  String get assistantQuickPromptCalendar => 'Tóm tắt lịch hôm nay của tôi';

  @override
  String get assistantQuickPromptExpense => 'Ghi nhanh một khoản chi cho bữa trưa';

  @override
  String get assistantQuickPromptFocus => 'Giúp tôi lên kế hoạch cho một khối tập trung tiếp theo';

  @override
  String get assistantQuickPromptTasks => 'Cho tôi xem các công việc khẩn cấp nhất';

  @override
  String get assistantReasoningLabel => 'Lý do';

  @override
  String get assistantRenameAction => 'Đổi tên';

  @override
  String get assistantRenameTitle => 'Đổi tên trợ lý';

  @override
  String get assistantReplyFailed => 'Mira chưa trả lời được. Tin nhắn của bạn đã được lưu.';

  @override
  String get assistantSaveAction => 'Lưu';

  @override
  String get assistantScrollToBottomAction => 'Tới tin mới nhất';

  @override
  String get assistantSearchModels => 'Tìm mô hình';

  @override
  String get assistantSeeLessLabel => 'Thu gọn';

  @override
  String get assistantSeeMoreLabel => 'Xem thêm';

  @override
  String get assistantSelectWorkspace => 'Chọn một không gian làm việc';

  @override
  String get assistantSendAction => 'Gửi tin nhắn';

  @override
  String get assistantSettingsTitle => 'Cài đặt Trợ lý';

  @override
  String get assistantShowBottomNavLabel => 'Hiện thanh điều hướng dưới';

  @override
  String get assistantSourceLabel => 'Nguồn';

  @override
  String get assistantSourcePersonal => 'Cá nhân';

  @override
  String get assistantSourceWorkspace => 'Không gian làm việc';

  @override
  String get assistantStandardLabel => 'Tiêu chuẩn';

  @override
  String get assistantStarterBacklog => 'Dọn backlog';

  @override
  String get assistantStarterCaptionBacklog => 'Tách các việc đang mở thành danh sách bước tiếp theo rõ ràng.';

  @override
  String get assistantStarterCaptionDraft => 'Soạn sẵn một cập nhật ngắn gọn trước khi gửi.';

  @override
  String get assistantStarterCaptionFocus => 'Để Mira gợi ý việc đáng làm nhất tiếp theo.';

  @override
  String get assistantStarterCaptionPlan => 'Cân bằng lịch họp, đầu việc và thời gian tập trung.';

  @override
  String get assistantStarterDraft => 'Cập nhật cho nhóm';

  @override
  String get assistantStarterFocus => 'Trọng tâm hôm nay';

  @override
  String get assistantStarterPlan => 'Kế hoạch hôm nay';

  @override
  String get assistantStarterTitle => 'Chưa biết bắt đầu từ đâu?';

  @override
  String get assistantTasksLabel => 'Công việc';

  @override
  String get assistantThinkingStatus => 'Đang suy nghĩ...';

  @override
  String get assistantToolCompleted => 'Hoàn tất';

  @override
  String get assistantToolGeneratedImage => 'Ảnh đã tạo';

  @override
  String get assistantToolImageUnavailable => 'Ảnh đã tạo hiện không khả dụng.';

  @override
  String get assistantToolLabel => 'Công cụ';

  @override
  String get assistantToolNoActionNeeded => 'Không cần dùng công cụ nào cho phản hồi này.';

  @override
  String get assistantToolSelectedTools => 'Công cụ đã chọn';

  @override
  String get assistantToolsLabel => 'Công cụ';

  @override
  String get assistantToolLabelTasksRead => 'Đã xem công việc của bạn';

  @override
  String get assistantToolLabelTasksReadRunning => 'Đang xem công việc của bạn';

  @override
  String get assistantToolLabelTaskCreate => 'Đã tạo công việc';

  @override
  String get assistantToolLabelTaskCreateRunning => 'Đang tạo công việc';

  @override
  String get assistantToolLabelTaskUpdate => 'Đã cập nhật công việc';

  @override
  String get assistantToolLabelTaskUpdateRunning => 'Đang cập nhật công việc';

  @override
  String get assistantToolLabelTaskComplete => 'Đã hoàn thành công việc';

  @override
  String get assistantToolLabelTaskCompleteRunning => 'Đang hoàn thành công việc';

  @override
  String get assistantToolLabelTaskDelete => 'Đã xóa công việc';

  @override
  String get assistantToolLabelTaskDeleteRunning => 'Đang xóa công việc';

  @override
  String get assistantToolLabelBoardsRead => 'Đã xem các bảng của bạn';

  @override
  String get assistantToolLabelBoardsReadRunning => 'Đang xem các bảng của bạn';

  @override
  String get assistantToolLabelBoardsWrite => 'Đã cập nhật các bảng';

  @override
  String get assistantToolLabelBoardsWriteRunning => 'Đang cập nhật các bảng';

  @override
  String get assistantToolLabelCalendarRead => 'Đã xem lịch của bạn';

  @override
  String get assistantToolLabelCalendarReadRunning => 'Đang xem lịch của bạn';

  @override
  String get assistantToolLabelCalendarWrite => 'Đã cập nhật lịch';

  @override
  String get assistantToolLabelCalendarWriteRunning => 'Đang cập nhật lịch';

  @override
  String get assistantToolLabelEmailRead => 'Đã xem email của bạn';

  @override
  String get assistantToolLabelEmailReadRunning => 'Đang xem email của bạn';

  @override
  String get assistantToolLabelEmailDraft => 'Đã soạn thư trả lời';

  @override
  String get assistantToolLabelEmailDraftRunning => 'Đang soạn thư trả lời';

  @override
  String get assistantToolLabelFinanceRead => 'Đã xem tài chính của bạn';

  @override
  String get assistantToolLabelFinanceReadRunning => 'Đang xem tài chính của bạn';

  @override
  String get assistantToolLabelFinanceWrite => 'Đã cập nhật tài chính';

  @override
  String get assistantToolLabelFinanceWriteRunning => 'Đang cập nhật tài chính';

  @override
  String get assistantToolLabelTimeRead => 'Đã xem dữ liệu theo dõi thời gian';

  @override
  String get assistantToolLabelTimeReadRunning => 'Đang xem dữ liệu theo dõi thời gian';

  @override
  String get assistantToolLabelTimeWrite => 'Đã cập nhật theo dõi thời gian';

  @override
  String get assistantToolLabelTimeWriteRunning => 'Đang cập nhật theo dõi thời gian';

  @override
  String get assistantToolLabelHealthRead => 'Đã xem sức khỏe và thói quen';

  @override
  String get assistantToolLabelHealthReadRunning => 'Đang xem sức khỏe và thói quen';

  @override
  String get assistantToolLabelHealthWrite => 'Đã ghi lại tiến độ';

  @override
  String get assistantToolLabelHealthWriteRunning => 'Đang ghi lại tiến độ';

  @override
  String get assistantToolLabelDayOverview => 'Đã xem tổng quan ngày';

  @override
  String get assistantToolLabelDayOverviewRunning => 'Đang xem tổng quan ngày';

  @override
  String get assistantToolLabelMemorySave => 'Đã lưu vào bộ nhớ';

  @override
  String get assistantToolLabelMemorySaveRunning => 'Đang lưu vào bộ nhớ';

  @override
  String get assistantToolLabelMemoryRead => 'Đã xem bộ nhớ';

  @override
  String get assistantToolLabelMemoryReadRunning => 'Đang xem bộ nhớ';

  @override
  String get assistantToolLabelMemoryWrite => 'Đã cập nhật bộ nhớ';

  @override
  String get assistantToolLabelMemoryWriteRunning => 'Đang cập nhật bộ nhớ';

  @override
  String get assistantToolLabelImage => 'Đã tạo hình ảnh';

  @override
  String get assistantToolLabelImageRunning => 'Đang tạo hình ảnh';

  @override
  String get assistantToolLabelQrCode => 'Đã tạo mã QR';

  @override
  String get assistantToolLabelQrCodeRunning => 'Đang tạo mã QR';

  @override
  String get assistantToolLabelWebSearch => 'Đã tìm kiếm trên web';

  @override
  String get assistantToolLabelWebSearchRunning => 'Đang tìm kiếm trên web';

  @override
  String get assistantToolLabelChecks => 'Đã chạy kiểm tra';

  @override
  String get assistantToolLabelChecksRunning => 'Đang chạy kiểm tra';

  @override
  String get assistantToolLabelFile => 'Đã đọc tệp';

  @override
  String get assistantToolLabelFileRunning => 'Đang đọc tệp';

  @override
  String get assistantToolLabelWorkspace => 'Đã xem không gian làm việc';

  @override
  String get assistantToolLabelWorkspaceRunning => 'Đang xem không gian làm việc';

  @override
  String get assistantToolLabelSettings => 'Đã cập nhật cài đặt';

  @override
  String get assistantToolLabelSettingsRunning => 'Đang cập nhật cài đặt';

  @override
  String get assistantToolLabelOpenApp => 'Đã mở ứng dụng';

  @override
  String get assistantToolLabelOpenAppRunning => 'Đang mở ứng dụng';

  @override
  String get assistantToolLabelView => 'Đã chuẩn bị giao diện';

  @override
  String get assistantToolLabelViewRunning => 'Đang chuẩn bị giao diện';

  @override
  String assistantToolStepCount(int count) {
    return '$count bước';
  }

  @override
  String assistantToolStepResultCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count kết quả',
      zero: 'Không có kết quả',
    );
    return '$_temp0';
  }

  @override
  String get assistantToolStepWorking => 'Đang xử lý…';

  @override
  String get assistantToolStepDetails => 'Chi tiết';

  @override
  String get assistantToolStepHideDetails => 'Ẩn chi tiết';

  @override
  String get assistantToolStepRunning => 'Đang thực hiện';

  @override
  String get assistantToolStepDone => 'Hoàn tất';

  @override
  String get assistantToolStepFailed => 'Không thể hoàn tất bước này';

  @override
  String get assistantToolStepsInProgress => 'Đang thực hiện các bước';

  @override
  String get assistantToolStepsDone => 'Đã hoàn tất các bước';

  @override
  String assistantToolStepsFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count bước cần chú ý',
    );
    return '$_temp0';
  }

  @override
  String get assistantUntitledChat => 'Đoạn chat chưa có tiêu đề';

  @override
  String get assistantUpcomingLabel => 'sắp tới';

  @override
  String get assistantVideoAttachment => 'Video';

  @override
  String get assistantViewOnlyLabel => 'Chỉ xem';

  @override
  String get assistantWorkspaceAwareDescription => 'Mira theo ngữ cảnh không gian làm việc cho việc lên kế hoạch, hỏi đáp và thao tác nhanh.';

  @override
  String get assistantWorkspaceCredits => 'Tín dụng không gian làm việc';

  @override
  String get assistantYouLabel => 'Bạn';

  @override
  String get authAddAccount => 'Thêm tài khoản';

  @override
  String get authAddAccountDescription => 'Đăng nhập bằng tài khoản khác trên thiết bị này.';

  @override
  String get authAddAccountFailed => 'Không thể bắt đầu thêm một tài khoản khác.';

  @override
  String get authAddAccountHint => 'Bạn đang thêm một tài khoản khác vào thiết bị này.';

  @override
  String get authAddAccountTitle => 'Thêm tài khoản';

  @override
  String get authAppleBrowserLaunchFailed => 'Không thể mở đăng nhập Apple lúc này.';

  @override
  String get authAppleSignInFailed => 'Đăng nhập Apple thất bại. Vui lòng thử lại.';

  @override
  String get authContinueWithApple => 'Tiếp tục với Apple';

  @override
  String get authContinueWithEmail => 'hoặc tiếp tục với email';

  @override
  String get authContinueWithGithub => 'Tiếp tục với GitHub';

  @override
  String get authContinueWithGoogle => 'Tiếp tục với Google';

  @override
  String get authContinueWithMicrosoft => 'Tiếp tục với Microsoft';

  @override
  String get authContinueWithQr => 'hoặc';

  @override
  String get authContinueWithSocial => 'hoặc dùng tài khoản mạng xã hội';

  @override
  String get authCurrentAccountBadge => 'Đang sử dụng';

  @override
  String get authCurrentAccountDescription => 'Đây là tài khoản đang được sử dụng trên thiết bị này.';

  @override
  String get authCurrentAccountTitle => 'Tài khoản hiện tại';

  @override
  String get authDeviceRevocationUnconfirmed => 'Đã xóa tài khoản khỏi thiết bị này. Không thể xác nhận rằng phiên đăng nhập trên máy chủ đã kết thúc.';

  @override
  String get authGithubBrowserLaunchFailed => 'Không thể mở đăng nhập GitHub lúc này.';

  @override
  String get authGoogleBrowserLaunchFailed => 'Không thể mở đăng nhập Google lúc này.';

  @override
  String get authGoogleSignInFailed => 'Đăng nhập Google thất bại. Vui lòng thử lại.';

  @override
  String get authLogOut => 'Đăng xuất';

  @override
  String get authLogOutConfirmDialogBody => 'Nếu có tài khoản đã lưu, ứng dụng sẽ chuyển sang tài khoản đó.';

  @override
  String get authLogOutConfirmDialogTitle => 'Đăng xuất khỏi thiết bị này?';

  @override
  String get authLogOutCurrent => 'Đăng xuất tài khoản hiện tại';

  @override
  String get authLogOutCurrentConfirm => 'Xóa tài khoản này khỏi thiết bị? Ứng dụng sẽ chuyển sang tài khoản đã lưu khác nếu phiên đăng nhập của tài khoản đó còn dùng được.';

  @override
  String get authLogOutCurrentDescription => 'Đăng xuất tài khoản này và tự động chuyển sang tài khoản đã lưu khác nếu có.';

  @override
  String get authLogOutCurrentFailed => 'Không thể đăng xuất tài khoản này.';

  @override
  String get authLogOutCurrentSuccess => 'Đã đăng xuất tài khoản hiện tại.';

  @override
  String get authManageAccounts => 'Quản lý tài khoản';

  @override
  String get authManageAccountsDescription => 'Thêm, xóa hoặc đăng xuất các tài khoản trên thiết bị này.';

  @override
  String get authManageAccountsEmpty => 'Không còn tài khoản nào khác được lưu trên thiết bị này.';

  @override
  String get authMicrosoftBrowserLaunchFailed => 'Không thể mở đăng nhập Microsoft lúc này.';

  @override
  String get authNoStoredAccounts => 'Chưa có tài khoản nào được lưu.';

  @override
  String get authRemoveAccount => 'Xóa tài khoản';

  @override
  String authRemoveAccountConfirm(Object name) {
    return 'Xóa $name khỏi thiết bị này? Bạn sẽ cần đăng nhập lại.';
  }

  @override
  String get authRemoveAccountFailed => 'Không thể xóa tài khoản này.';

  @override
  String get authRemoveAccountSuccess => 'Đã xóa tài khoản thành công.';

  @override
  String get authSavedAccountBadge => 'Đã lưu trên thiết bị';

  @override
  String get authSavedAccountsDescription => 'Quản lý các tài khoản được lưu trên thiết bị này mà không đổi tài khoản hiện tại.';

  @override
  String get authSavedAccountsTitle => 'Tài khoản đã lưu';

  @override
  String get authSignInAgain => 'Đăng nhập lại';

  @override
  String get authSwitchAccount => 'Chuyển tài khoản';

  @override
  String get authSwitchAccountDescription => 'Chọn một tài khoản đã lưu để tiếp tục.';

  @override
  String get authSwitchAccountFailed => 'Không thể chuyển tài khoản.';

  @override
  String get authSwitchAccountSuccess => 'Đã chuyển tài khoản.';

  @override
  String get cacheCategoryCalendar => 'Lịch';

  @override
  String get cacheCategoryFinance => 'Tài chính';

  @override
  String get cacheCategoryMail => 'Thư';

  @override
  String get cacheCategoryMailMedia => 'Hình ảnh thư';

  @override
  String get cacheCategoryMessages => 'Tin nhắn và ghi chú';

  @override
  String get cacheCategoryOther => 'Dữ liệu khác';

  @override
  String get cacheCategoryTasks => 'Công việc';

  @override
  String get cacheStorageClear => 'Xóa dữ liệu đệm';

  @override
  String get cacheStorageClearDescription => 'Dữ liệu đã tải sẽ được tải lại khi cần. Các thay đổi ngoại tuyến đang chờ vẫn được giữ.';

  @override
  String get cacheStorageDescription => 'Xem dữ liệu đệm theo loại và chọn dung lượng tối đa.';

  @override
  String get cacheStorageError => 'Không thể đọc hoặc cập nhật dữ liệu đệm. Hãy thử lại.';

  @override
  String get cacheStorageEstimateNote => 'Dung lượng dữ liệu đã lưu ước tính. Dữ liệu mã hóa và bộ nhớ đệm hệ thống có thể khác.';

  @override
  String get cacheStorageLimit => 'Dung lượng dữ liệu đệm tối đa';

  @override
  String get cacheStorageTitle => 'Bộ nhớ và dữ liệu đệm';

  @override
  String get calendarSearchEvents => 'Tìm sự kiện đã tải';

  @override
  String get calendarTimedEvents => 'Có giờ';

  @override
  String get taskBoardsSortDefault => 'Thứ tự mặc định';

  @override
  String get taskBoardsSortNameAsc => 'Tên A–Z';

  @override
  String get taskBoardsSortNameDesc => 'Tên Z–A';

  @override
  String get taskBoardsSortNewest => 'Mới nhất trước';

  @override
  String get taskBoardsSortOldest => 'Cũ nhất trước';

  @override
  String get taskBoardsSearch => 'Tìm bảng';

  @override
  String get calendarAgendaEmpty => 'Không có sự kiện sắp tới';

  @override
  String get calendarAgendaView => 'Lịch trình';

  @override
  String calendarEventCount(int count) {
    return '$count sự kiện';
  }

  @override
  String get calendarExpandMonth => 'Mở rộng lịch tháng';

  @override
  String get calendarCollapseMonth => 'Thu gọn lịch tháng';

  @override
  String get calendarHasEvents => 'Có sự kiện';

  @override
  String get calendarNowLabel => 'Bây giờ';

  @override
  String get calendarAllDay => 'Cả ngày';

  @override
  String calendarAllDayProgress(int current, int total) {
    return 'Ngày $current / $total';
  }

  @override
  String get calendarConnectionsAccounts => 'Tài khoản đã kết nối';

  @override
  String get calendarConnectionsAddAccount => 'Thêm tài khoản';

  @override
  String get calendarConnectionsDisconnect => 'Ngắt kết nối';

  @override
  String calendarConnectionsDisconnectConfirm(String account) {
    return 'Ngắt kết nối $account? Các lịch liên quan sẽ bị vô hiệu hóa.';
  }

  @override
  String get calendarConnectionsEmpty => 'Chưa có tài khoản nào được kết nối';

  @override
  String get calendarConnectionsTitle => 'Quản lý tài khoản lịch';

  @override
  String get calendarDayView => 'Ngày';

  @override
  String get calendarDeleteConfirm => 'Xóa sự kiện này?';

  @override
  String get calendarDeleteEvent => 'Xóa sự kiện';

  @override
  String get calendarEditEvent => 'Sửa sự kiện';

  @override
  String get calendarEmpty => 'Không có sự kiện';

  @override
  String get calendarEventAllDay => 'Cả ngày';

  @override
  String get calendarEventCancel => 'Hủy';

  @override
  String get calendarEventColor => 'Màu sắc';

  @override
  String get calendarEventCreate => 'Tạo sự kiện';

  @override
  String get calendarEventCreated => 'Đã tạo sự kiện';

  @override
  String get calendarEventDelete => 'Xóa';

  @override
  String get calendarEventDeleted => 'Đã xóa sự kiện';

  @override
  String get calendarEventDescription => 'Mô tả';

  @override
  String get calendarEventDescriptionHint => 'Thêm mô tả';

  @override
  String get calendarEventEndDate => 'Ngày kết thúc';

  @override
  String get calendarEventEndTime => 'Giờ kết thúc';

  @override
  String get calendarEventLocation => 'Địa điểm';

  @override
  String get calendarEventLocationHint => 'Thêm địa điểm';

  @override
  String get calendarEventOpenLocation => 'Mở trong Bản đồ';

  @override
  String get calendarEventSave => 'Lưu';

  @override
  String get calendarEventStartDate => 'Ngày bắt đầu';

  @override
  String get calendarEventStartTime => 'Giờ bắt đầu';

  @override
  String get calendarEventTitle => 'Tiêu đề';

  @override
  String get calendarEventTitleHint => 'Thêm tiêu đề';

  @override
  String get calendarEventTitleRequired => 'Tiêu đề là bắt buộc';

  @override
  String get calendarEventUnavailable => 'Sự kiện này không còn khả dụng.';

  @override
  String get calendarEventUpdate => 'Cập nhật sự kiện';

  @override
  String get calendarEventUpdated => 'Đã cập nhật sự kiện';

  @override
  String calendarGoogleColorEvent(String id) {
    return 'Màu Google $id';
  }

  @override
  String get calendarGoogleColorInherit => 'Dùng màu lịch';

  @override
  String calendarGoogleColorLabel(String id) {
    return 'Nhãn tùy chỉnh $id';
  }

  @override
  String get calendarInvalidLocalTime => 'Chọn thời gian bắt đầu và kết thúc hợp lệ. Một số thời điểm không tồn tại khi đổi giờ mùa hè.';

  @override
  String get calendarMonthView => 'Tháng';

  @override
  String get calendarNewEvent => 'Sự kiện mới';

  @override
  String get calendarNoEvents => 'Không có sự kiện cho ngày này';

  @override
  String get calendarProviderColorSeparateEdit => 'Lưu các thay đổi khác trước khi đổi màu Google.';

  @override
  String get calendarThreeDayView => '3 Ngày';

  @override
  String get calendarTitle => 'Lịch';

  @override
  String get calendarToday => 'Hôm nay';

  @override
  String get calendarWeekView => 'Tuần';

  @override
  String get calendarYearView => 'Năm';

  @override
  String get camera => 'Camera';

  @override
  String get captchaError => 'Kiểm tra bảo mật thất bại. Vui lòng thử lại.';

  @override
  String get chatAccept => 'Chấp nhận';

  @override
  String get chatAccepted => 'Đã chấp nhận';

  @override
  String get chatActive => 'Đang hoạt động';

  @override
  String get chatAi => 'AI';

  @override
  String get chatAiModel => 'Mô hình AI';

  @override
  String get chatAiSettings => 'Cài đặt AI';

  @override
  String get chatAll => 'Tất cả';

  @override
  String get chatArchive => 'Lưu trữ';

  @override
  String get chatArchived => 'Đã lưu trữ';

  @override
  String get chatAttach => 'Đính kèm tệp';

  @override
  String get chatChannels => 'Kênh';

  @override
  String get chatConversationDescriptionHint => 'Mô tả';

  @override
  String get chatConversationTitleHint => 'Tiêu đề cuộc trò chuyện';

  @override
  String get chatConversationType => 'Loại cuộc trò chuyện';

  @override
  String get chatCost => 'Chi phí';

  @override
  String get chatCreate => 'Tạo';

  @override
  String get chatCreateConversation => 'Tạo cuộc trò chuyện';

  @override
  String get chatDecline => 'Từ chối';

  @override
  String get chatDeleteConversation => 'Xóa cuộc trò chuyện';

  @override
  String get chatDeleteConversationConfirm => 'Thao tác này lưu trữ cuộc trò chuyện với bạn, hoặc rời nhóm. Tin nhắn không bị xóa với mọi người.';

  @override
  String get chatDetails => 'Chi tiết';

  @override
  String get chatDirect => 'Trực tiếp';

  @override
  String get chatDirectory => 'Danh bạ';

  @override
  String get chatEmailHint => 'Địa chỉ email';

  @override
  String get chatFiles => 'Tệp';

  @override
  String get chatFriendRequests => 'Lời mời kết bạn';

  @override
  String get chatGroups => 'Nhóm';

  @override
  String get chatIncoming => 'Đến';

  @override
  String get chatLeaveConversation => 'Rời trò chuyện';

  @override
  String get chatLeaveConversationConfirm => 'Bạn không còn thấy cuộc trò chuyện này. Tin nhắn vẫn còn với những người khác.';

  @override
  String get chatLinks => 'Liên kết';

  @override
  String get chatLoadMore => 'Tải thêm';

  @override
  String get chatLoading => 'Đang tải...';

  @override
  String get chatMembers => 'Thành viên';

  @override
  String chatMembersCount(num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count thành viên',
      one: '$count thành viên',
    );
    return '$_temp0';
  }

  @override
  String get chatMessagePlaceholder => 'Tin nhắn';

  @override
  String get chatMessagesLoadError => 'Không thể tải tin nhắn.';

  @override
  String get chatMuteNotifications => 'Tắt thông báo';

  @override
  String get chatMuteNotificationsDescription => 'Tin nhắn mới không kêu.';

  @override
  String get chatNew => 'Cuộc trò chuyện mới';

  @override
  String get chatNotifications => 'Thông báo';

  @override
  String get chatNoAccessDescription => 'Bạn không có quyền xem trò chuyện trong workspace này.';

  @override
  String get chatNoAccessTitle => 'Không thể dùng trò chuyện';

  @override
  String get chatNoConversationsDescription => 'Tạo cuộc trò chuyện hoặc chọn một người trong danh bạ.';

  @override
  String get chatNoConversationsTitle => 'Chưa có cuộc trò chuyện';

  @override
  String get chatNoDirectoryResults => 'Không tìm thấy người nào.';

  @override
  String get chatNoMembers => 'Chưa có thành viên.';

  @override
  String get chatNoMessagesDescription => 'Gửi tin nhắn đầu tiên để bắt đầu cuộc trò chuyện.';

  @override
  String get chatNoMessagesTitle => 'Chưa có tin nhắn';

  @override
  String get chatNoSearchResults => 'Không tìm thấy kết quả.';

  @override
  String get chatNoSharedContent => 'Chưa có nội dung được chia sẻ.';

  @override
  String get chatNoWorkspace => 'Chọn workspace để dùng trò chuyện.';

  @override
  String get chatObservability => 'Quan sát';

  @override
  String get chatOutgoing => 'Đã gửi';

  @override
  String get chatPersonal => 'Cá nhân';

  @override
  String get chatPhotos => 'Ảnh';

  @override
  String get chatPin => 'Ghim';

  @override
  String get chatPinned => 'Đã ghim';

  @override
  String get chatRetry => 'Thử lại';

  @override
  String chatSafetyAlsoBlock(Object name) {
    return 'Chặn luôn $name';
  }

  @override
  String chatSafetyAlsoReport(Object name) {
    return 'Báo cáo luôn $name';
  }

  @override
  String get chatSafetyBlock => 'Chặn';

  @override
  String get chatSafetyBlockFailed => 'Không chặn được. Vui lòng thử lại.';

  @override
  String get chatSafetyBlockHidden => 'Tin nhắn của họ sẽ bị ẩn khỏi các cuộc trò chuyện của bạn, kể cả nhóm chung.';

  @override
  String get chatSafetyBlockNoMessages => 'Họ không thể nhắn tin hay gửi lời mời kết bạn cho bạn.';

  @override
  String chatSafetyBlockTitle(Object name) {
    return 'Chặn $name?';
  }

  @override
  String get chatSafetyBlockUndo => 'Bạn có thể bỏ chặn trong Cài đặt › Quyền riêng tư › Người đã chặn.';

  @override
  String get chatSafetyBlockUnfriend => 'Hai bạn sẽ không còn là bạn bè và họ không được thông báo.';

  @override
  String chatSafetyBlockUser(Object name) {
    return 'Chặn $name';
  }

  @override
  String chatSafetyBlocked(Object name) {
    return 'Đã chặn $name';
  }

  @override
  String get chatSafetyBlockedPeople => 'Người đã chặn';

  @override
  String get chatSafetyBlockedPeopleEmpty => 'Bạn chưa chặn ai';

  @override
  String get chatSafetyCannotMessage => 'Bạn không thể nhắn tin cho người này';

  @override
  String get chatSafetyDetailsLabel => 'Chi tiết (không bắt buộc)';

  @override
  String get chatSafetyDetailsPlaceholder => 'Hãy cho chúng tôi biết chuyện gì đã xảy ra';

  @override
  String get chatSafetyReasonHarassment => 'Quấy rối hoặc bắt nạt';

  @override
  String get chatSafetyReasonHate => 'Ngôn từ thù ghét';

  @override
  String get chatSafetyReasonImpersonation => 'Mạo danh';

  @override
  String get chatSafetyReasonLabel => 'Lý do';

  @override
  String get chatSafetyReasonOther => 'Lý do khác';

  @override
  String get chatSafetyReasonSexual => 'Nội dung tình dục';

  @override
  String get chatSafetyReasonSpam => 'Tin rác hoặc lừa đảo';

  @override
  String get chatSafetyReasonViolence => 'Bạo lực hoặc đe dọa';

  @override
  String chatSafetyReportDescription(Object name) {
    return '$name sẽ không được thông báo. Đội ngũ của chúng tôi xem xét báo cáo và gỡ nội dung vi phạm tiêu chuẩn cộng đồng.';
  }

  @override
  String get chatSafetyReportFailed => 'Không gửi được báo cáo. Vui lòng thử lại.';

  @override
  String get chatSafetyReportMessage => 'Báo cáo tin nhắn';

  @override
  String get chatSafetyReportRateLimited => 'Bạn đã gửi quá nhiều báo cáo. Vui lòng thử lại sau.';

  @override
  String get chatSafetyReportSent => 'Đã gửi báo cáo';

  @override
  String chatSafetyReportUser(Object name) {
    return 'Báo cáo $name';
  }

  @override
  String get chatSafetySendReport => 'Gửi báo cáo';

  @override
  String get chatSafetyUnblock => 'Bỏ chặn';

  @override
  String get chatSafetyUnblockFailed => 'Không bỏ chặn được. Vui lòng thử lại.';

  @override
  String chatSafetyUnblocked(Object name) {
    return 'Đã bỏ chặn $name';
  }

  @override
  String get chatSaveSettings => 'Lưu cài đặt';

  @override
  String get chatSearch => 'Tìm kiếm';

  @override
  String get chatSearchMessages => 'Tìm tin nhắn';

  @override
  String get chatSearchPeople => 'Tìm người';

  @override
  String get chatSelectParticipants => 'Chọn người tham gia';

  @override
  String get chatShared => 'Đã chia sẻ';

  @override
  String get chatSystemPrompt => 'Prompt hệ thống';

  @override
  String get chatTitle => 'Trò chuyện';

  @override
  String get chatTokens => 'Token';

  @override
  String get chatUnpin => 'Bỏ ghim';

  @override
  String get chatUntitled => 'Cuộc trò chuyện chưa đặt tên';

  @override
  String get chatWorkspace => 'Workspace';

  @override
  String get chatActionFailed => 'Không thể hoàn tất. Hãy thử lại.';

  @override
  String get chatAddReaction => 'Thêm cảm xúc';

  @override
  String get chatAiAgents => 'Trợ lý AI';

  @override
  String chatAttachmentCount(num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tệp đính kèm',
      one: '$count tệp đính kèm',
    );
    return '$_temp0';
  }

  @override
  String get chatAttachmentOpenError => 'Không thể mở tệp này.';

  @override
  String get chatCancelReply => 'Hủy trả lời';

  @override
  String get chatCopyText => 'Sao chép văn bản';

  @override
  String get chatDeleteMessage => 'Xóa tin nhắn';

  @override
  String get chatDeleteMessageConfirm => 'Mọi người trong cuộc trò chuyện sẽ thấy tin nhắn đã bị xóa.';

  @override
  String get chatDirectMessages => 'Tin nhắn trực tiếp';

  @override
  String get chatEdited => 'Đã sửa';

  @override
  String get chatJumpToOriginal => 'Xem tin nhắn gốc';

  @override
  String get chatLoadOlderMessages => 'Tải tin nhắn cũ hơn';

  @override
  String get chatMessageCopied => 'Đã sao chép tin nhắn';

  @override
  String get chatMessageDeleted => 'Tin nhắn đã bị xóa';

  @override
  String get chatNewMessages => 'Tin nhắn mới';

  @override
  String get chatOriginalUnavailable => 'Không có tin nhắn gốc';

  @override
  String chatPreviewFromSender(Object name, Object message) {
    return '$name: $message';
  }

  @override
  String chatPreviewFromYou(Object message) {
    return 'Bạn: $message';
  }

  @override
  String chatReactWith(Object emoji) {
    return 'Thả $emoji';
  }

  @override
  String chatReactionSummary(Object emoji, num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count lượt',
      one: '$count lượt',
    );
    return '$emoji, $_temp0';
  }

  @override
  String get chatReply => 'Trả lời';

  @override
  String chatReplyingTo(Object name) {
    return 'Đang trả lời $name';
  }

  @override
  String get chatSearchConversations => 'Cuộc trò chuyện';

  @override
  String get chatSearchHint => 'Tìm người, kênh và tin nhắn.';

  @override
  String get chatSearchMessagesSection => 'Tin nhắn';

  @override
  String get chatSeen => 'Đã xem';

  @override
  String chatSeenByCount(int count) {
    return '$count người đã xem';
  }

  @override
  String chatSeenByNames(Object names) {
    return '$names đã xem';
  }

  @override
  String get chatSelectConversationDescription => 'Chọn một cuộc trò chuyện trong danh sách để đọc và trả lời.';

  @override
  String get chatSelectConversationTitle => 'Chưa mở cuộc trò chuyện';

  @override
  String get chatSystemEvent => 'Cuộc trò chuyện đã được cập nhật';

  @override
  String get chatToday => 'Hôm nay';

  @override
  String chatTypingMany(Object count) {
    return '$count người đang nhập';
  }

  @override
  String chatTypingOne(Object name) {
    return '$name đang nhập';
  }

  @override
  String get chatUnknownSender => 'Không rõ';

  @override
  String chatUnreadCount(num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tin chưa đọc',
      one: '$count tin chưa đọc',
    );
    return '$_temp0';
  }

  @override
  String get chatYesterday => 'Hôm qua';

  @override
  String get cmsAllCollections => 'Tất cả bộ sưu tập';

  @override
  String get cmsArchivedBacklog => 'Nội dung lưu trữ';

  @override
  String get cmsCollection => 'Bộ sưu tập';

  @override
  String get cmsCollectionCreated => 'Đã tạo bộ sưu tập.';

  @override
  String get cmsCollectionDeleted => 'Đã xóa bộ sưu tập.';

  @override
  String get cmsCollectionEnabled => 'Đang bật';

  @override
  String get cmsCollectionType => 'Loại bộ sưu tập';

  @override
  String get cmsCollectionUpdated => 'Đã lưu bộ sưu tập.';

  @override
  String get cmsCollections => 'Bộ sưu tập';

  @override
  String get cmsDeleteCollection => 'Xóa bộ sưu tập';

  @override
  String get cmsDeleteCollectionConfirm => 'Xóa bộ sưu tập này? Các mục trong bộ sưu tập có thể bị ảnh hưởng.';

  @override
  String get cmsDeleteEntry => 'Xóa mục nội dung';

  @override
  String get cmsDeleteEntryConfirm => 'Xóa mục nội dung này? Thao tác này không thể hoàn tác.';

  @override
  String get cmsDescription => 'Mô tả';

  @override
  String get cmsEditCollection => 'Chỉnh sửa bộ sưu tập';

  @override
  String get cmsEditEntry => 'Chỉnh sửa mục nội dung';

  @override
  String get cmsEntries => 'Mục nội dung';

  @override
  String get cmsEntryCreated => 'Đã tạo mục nội dung.';

  @override
  String get cmsEntryDeleted => 'Đã xóa mục nội dung.';

  @override
  String get cmsEntryUpdated => 'Đã lưu mục nội dung.';

  @override
  String get cmsLibrary => 'Thư viện';

  @override
  String get cmsNeedsAttention => 'Cần xử lý';

  @override
  String get cmsNewCollection => 'Bộ sưu tập mới';

  @override
  String get cmsNewEntry => 'Mục nội dung mới';

  @override
  String get cmsNoAccess => 'CMS chưa khả dụng cho workspace này.';

  @override
  String get cmsNoCollections => 'Chưa có bộ sưu tập nào.';

  @override
  String get cmsNoEntries => 'Chưa có mục nội dung nào.';

  @override
  String get cmsNotEnabledAction => 'Mở Ứng dụng';

  @override
  String get cmsNotEnabledMessage => 'Workspace này chưa bật CMS. Hãy nhờ quản trị viên workspace kết nối một dự án nội dung.';

  @override
  String get cmsNotEnabledTitle => 'CMS chưa được bật';

  @override
  String get cmsOverview => 'Tổng quan';

  @override
  String get cmsQueueEmpty => 'Không có gì đang chờ ở đây.';

  @override
  String get cmsScheduledSoon => 'Sắp xuất bản';

  @override
  String get cmsSearchHint => 'Tìm bộ sưu tập và bài viết';

  @override
  String get cmsSlug => 'Slug';

  @override
  String get cmsStatus => 'Trạng thái';

  @override
  String get cmsStatusArchived => 'Đã lưu trữ';

  @override
  String get cmsStatusDraft => 'Bản nháp';

  @override
  String get cmsStatusPublished => 'Đã xuất bản';

  @override
  String get cmsStatusScheduled => 'Đã lên lịch';

  @override
  String get cmsSubtitle => 'Phụ đề';

  @override
  String get cmsSubtitleApp => 'Quản lý bộ sưu tập nội dung, mục nội dung và hàng đợi xuất bản.';

  @override
  String get cmsSummary => 'Tóm tắt';

  @override
  String get cmsTitle => 'Tiêu đề';

  @override
  String get cmsTitleApp => 'CMS';

  @override
  String get cmsPipelineEyebrow => 'Quy trình xuất bản';

  @override
  String cmsPublishedOfTotal(int published, int total) {
    return 'Đã xuất bản $published/$total';
  }

  @override
  String cmsPipelineSupporting(int drafts, int scheduled) {
    return '$drafts bản nháp · $scheduled đã lên lịch';
  }

  @override
  String cmsEntryCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count mục',
    );
    return '$_temp0';
  }

  @override
  String get cmsCollectionDisabled => 'Đã tắt';

  @override
  String get cmsCollectionsProgress => 'Xuất bản theo bộ sưu tập';

  @override
  String get cmsNoCollectionsMessage => 'Bộ sưu tập nhóm một loại nội dung, như bài viết hoặc sự kiện. Hãy tạo một bộ sưu tập để bắt đầu viết.';

  @override
  String get cmsNoEntriesMatch => 'Không có mục nội dung nào khớp bộ lọc.';

  @override
  String get cmsNoEntriesMatchMessage => 'Thử trạng thái hoặc bộ sưu tập khác, hoặc xóa từ khóa tìm kiếm.';

  @override
  String get cmsFilterByCollection => 'Lọc theo bộ sưu tập';

  @override
  String get cmsDetailsSection => 'Chi tiết';

  @override
  String get cmsPublishingSection => 'Xuất bản';

  @override
  String get cmsLoadFailed => 'Không thể tải nội dung';

  @override
  String get cmsRefreshFailed => 'Không thể làm mới. Đang hiển thị nội dung đã tải gần nhất.';

  @override
  String get commandPaletteActionUnavailable => 'Thao tác này không dùng được tại đây.';

  @override
  String get commandPaletteActions => 'Thao tác';

  @override
  String get commandPaletteCommands => 'Lệnh';

  @override
  String get commandPaletteControl => 'Ctrl';

  @override
  String get commandPaletteDestinations => 'Đi đến';

  @override
  String get commandPaletteEnterKey => 'Enter';

  @override
  String get commandPaletteEscapeKey => 'Esc';

  @override
  String get commandPaletteMoveSelection => 'Di chuyển vùng chọn';

  @override
  String get commandPaletteNewChat => 'Cuộc trò chuyện mới với Mira';

  @override
  String get commandPaletteNewItem => 'Tạo mục mới';

  @override
  String get commandPaletteNewItemDescription => 'Tạo cuộc trò chuyện trong Mira, tạo công việc ở nơi khác';

  @override
  String get commandPaletteNoResults => 'Không tìm thấy công việc hoặc ghi chú phù hợp';

  @override
  String get commandPalettePlaceholder => 'Tìm lệnh, công việc và ghi chú';

  @override
  String get commandPaletteRecent => 'Gần đây';

  @override
  String get commandPaletteRunSelection => 'Chạy lệnh đã chọn';

  @override
  String get commandPaletteSearchResults => 'Công việc và ghi chú';

  @override
  String get commandPaletteSearchUnavailable => 'Không thể tải một số kết quả tìm kiếm.';

  @override
  String get commandPaletteShortcuts => 'Phím tắt';

  @override
  String get commandPaletteSwitchWorkspace => 'Chuyển không gian làm việc';

  @override
  String get commandPaletteTitle => 'Bảng lệnh';

  @override
  String get commandPaletteToggleTheme => 'Chuyển giao diện sáng hoặc tối';

  @override
  String get commandPaletteUntitledTask => 'Công việc chưa có tiêu đề';

  @override
  String get commonActive => 'Đang hoạt động';

  @override
  String get commonAll => 'Tất cả';

  @override
  String get commonApply => 'Áp dụng';

  @override
  String get commonArchived => 'Đã lưu trữ';

  @override
  String get commonBackfilled => 'Đã backfill';

  @override
  String get commonCancel => 'Hủy';

  @override
  String get commonClear => 'Xóa';

  @override
  String get commonClearSearch => 'Xóa tìm kiếm';

  @override
  String get commonCopy => 'Sao chép';

  @override
  String get commonCreate => 'Tạo';

  @override
  String get commonCreated => 'Đã tạo';

  @override
  String get commonDelete => 'Xóa';

  @override
  String get commonDeleted => 'Đã xóa';

  @override
  String get commonDone => 'Xong';

  @override
  String get commonEdit => 'Chỉnh sửa';

  @override
  String get commonFilters => 'Bộ lọc';

  @override
  String get commonImport => 'Nhập';

  @override
  String get commonLinked => 'Đã liên kết';

  @override
  String get commonLive => 'Trực tiếp';

  @override
  String get commonLoadMore => 'Tải thêm';

  @override
  String get commonLoading => 'Đang tải';

  @override
  String get commonMoreOptions => 'Tùy chọn khác';

  @override
  String get commonNext => 'Tiếp';

  @override
  String get commonNoSearchResults => 'Không có kết quả phù hợp';

  @override
  String get commonOff => 'Tắt';

  @override
  String get commonOn => 'Bật';

  @override
  String get commonOpen => 'Mở';

  @override
  String get commonPressBackAgainToExit => 'Nhấn quay lại lần nữa để thoát';

  @override
  String get commonPressBackAgainToExitHint => 'Nhấn quay lại lần nữa trong vòng 2 giây để đóng ứng dụng.';

  @override
  String get commonPrevious => 'Trước';

  @override
  String get commonReactivated => 'Kích hoạt lại';

  @override
  String get commonRefresh => 'Làm mới';

  @override
  String get commonRename => 'Đổi tên';

  @override
  String get commonRequired => 'Cần xử lý';

  @override
  String get commonRetry => 'Thử lại';

  @override
  String get commonSave => 'Lưu';

  @override
  String get commonSearch => 'Tìm kiếm';

  @override
  String get commonSelectDate => 'Chọn ngày';

  @override
  String get commonShare => 'Chia sẻ';

  @override
  String get commonShowLess => 'Thu gọn';

  @override
  String get commonShowMore => 'Xem thêm';

  @override
  String get commonSomethingWentWrong => 'Đã xảy ra lỗi';

  @override
  String get commonUpdated => 'Đã cập nhật';

  @override
  String get commonVirtual => 'Ảo';

  @override
  String get commonWithGroups => 'Có nhóm';

  @override
  String get commonWithoutGroups => 'Không có nhóm';

  @override
  String get connectedOnboardingSettingsDescription => 'Xem lại hồ sơ, không gian và mối quan tâm mà không thay đổi dữ liệu của bạn.';

  @override
  String get connectedOnboardingSettingsTitle => 'Mở lại hướng dẫn Tuturuuu';

  @override
  String connectedOnboardingStep(int step, int total) {
    return 'Bước $step/$total';
  }

  @override
  String get counterAppBarTitle => 'Bộ đếm';

  @override
  String get contactsAbsent => 'Vắng';

  @override
  String get contactsAnnouncements => 'Thông báo';

  @override
  String get contactsApprovalApprove => 'Phê duyệt';

  @override
  String get contactsApprovalConfirm => 'Phê duyệt mục này?';

  @override
  String get contactsApprovalFeedbackRequired => 'Thêm nhận xét trước khi phê duyệt báo cáo này.';

  @override
  String get contactsApprovalNotes => 'Ghi chú';

  @override
  String get contactsApprovalReason => 'Lý do từ chối';

  @override
  String get contactsApprovalReject => 'Từ chối';

  @override
  String get contactsApprovals => 'Phê duyệt';

  @override
  String get contactsAttendance => 'Điểm danh';

  @override
  String get contactsAttendanceClear => 'Chưa điểm danh';

  @override
  String get contactsAttendanceHistoryEmpty => 'Không có điểm danh trong tháng này';

  @override
  String get contactsAttendanceUnavailable => 'Không có quyền xem điểm danh';

  @override
  String get contactsAttendanceOffline => 'Không thể xem điểm danh khi ngoại tuyến';

  @override
  String get contactsPreviousMonth => 'Tháng trước';

  @override
  String get contactsNextMonth => 'Tháng sau';

  @override
  String contactsAttendanceForDay(String group, String date) {
    return '$group · $date';
  }

  @override
  String get contactsAttendanceLessonRequired => 'Lớp có nhiều buổi học trong ngày này. Hãy mở buổi học trong Lịch để điểm danh. Với ngày đã qua, hãy dùng trang web.';

  @override
  String get contactsAttendanceSaved => 'Đã lưu điểm danh.';

  @override
  String get contactsAttentionCaption => 'Trong danh sách đã tải';

  @override
  String get contactsColorEnergy => 'Năng lượng';

  @override
  String get contactsColorGrowth => 'Tăng trưởng';

  @override
  String get contactsColorImpact => 'Tác động';

  @override
  String get contactsColorInnovation => 'Đổi mới';

  @override
  String get contactsCreateGroup => 'Tạo nhóm';

  @override
  String get contactsCreateTag => 'Tạo thẻ';

  @override
  String get contactsDeleteGroupConfirm => 'Xóa nhóm này?';

  @override
  String get contactsDeleteTagConfirm => 'Xóa thẻ này?';

  @override
  String get contactsDetails => 'Chi tiết';

  @override
  String get contactsEditSession => 'Chỉnh sửa buổi học';

  @override
  String get contactsEditSessionOnce => 'Chỉ buổi này';

  @override
  String get contactsEditSessionDenied => 'Bạn không còn quyền chỉnh sửa buổi học này.';

  @override
  String get contactsEditSessionOffline => 'Kết nối Internet để chỉnh sửa buổi học này.';

  @override
  String get contactsEditSessionInvalidTime => 'Thời điểm này không khả dụng trong múi giờ của buổi học.';

  @override
  String get contactsEditSessionInvalidRange => 'Thời gian kết thúc phải sau thời gian bắt đầu.';

  @override
  String get crmGroupPosts => 'Bài đăng nhóm';

  @override
  String get crmGroupPostsEmpty => 'Chưa có bài đăng nhóm';

  @override
  String get crmGroupPostUntitled => 'Bài đăng không có tiêu đề';

  @override
  String get crmGroupPostTitle => 'Tiêu đề';

  @override
  String get crmGroupPostContent => 'Nội dung';

  @override
  String get crmGroupPostNotes => 'Ghi chú';

  @override
  String get crmGroupPostSaveUnconfirmed => 'Không thể xác nhận đã lưu. Hãy tải lại để kiểm tra bài đăng trước khi chỉnh sửa tiếp.';

  @override
  String get contactsEditGroup => 'Sửa nhóm';

  @override
  String get contactsEditTag => 'Sửa thẻ';

  @override
  String get contactsEmpty => 'Chưa có liên hệ';

  @override
  String get contactsEmptyGroups => 'Chưa có nhóm';

  @override
  String get contactsEmptySchedule => 'Không có buổi học trong hai tuần tới';

  @override
  String get contactsEmptySearch => 'Không có liên hệ khớp với tìm kiếm';

  @override
  String get contactsEmptyTags => 'Chưa có thẻ';

  @override
  String get contactsEndDate => 'Ngày kết thúc';

  @override
  String get contactsGroupGuest => 'Nhóm khách';

  @override
  String get contactsGroupName => 'Tên nhóm';

  @override
  String get contactsGroupNameHint => 'ví dụ: Lớp sáng';

  @override
  String get contactsGroupNotes => 'Ghi chú';

  @override
  String get contactsGroups => 'Nhóm';

  @override
  String get contactsGuestLeads => 'Khách tiềm năng';

  @override
  String get contactsHeroQuestion => 'Ai cần được chú ý?';

  @override
  String get contactsLate => 'Muộn';

  @override
  String get contactsLinkedAccounts => 'Tài khoản đã liên kết';

  @override
  String get contactsMetrics => 'Chỉ số';

  @override
  String get contactsPeople => 'Mọi người';

  @override
  String get contactsPresent => 'Có mặt';

  @override
  String get contactsPermissionDenied => 'Bạn không có quyền xem danh bạ này.';

  @override
  String get contactsReportCadence => 'Chu kỳ báo cáo';

  @override
  String get contactsReportEmptyList => 'Chưa có báo cáo.';

  @override
  String get contactsReportMonthly => 'Hằng tháng';

  @override
  String get contactsReportQuarterly => 'Hằng quý';

  @override
  String get contactsReportSearchHint => 'Tìm báo cáo';

  @override
  String get contactsReportWeekly => 'Hằng tuần';

  @override
  String get contactsReportYearly => 'Hằng năm';

  @override
  String get contactsReportCreate => 'Tạo báo cáo';

  @override
  String get contactsReportEdit => 'Chỉnh sửa báo cáo';

  @override
  String get contactsReportTitle => 'Tiêu đề báo cáo';

  @override
  String get contactsReportTitleHint => 'Nhập tiêu đề';

  @override
  String get contactsReportContentHint => 'Nhập nội dung báo cáo';

  @override
  String get contactsReportFeedbackHint => 'Nhập nhận xét';

  @override
  String get contactsReportOffline => 'Kết nối Internet để lưu báo cáo.';

  @override
  String get contactsReportSaveUncertain => 'Không thể xác nhận đã lưu. Hãy đóng và tải lại trước khi thử lại.';

  @override
  String get contactsReportContent => 'Nội dung báo cáo';

  @override
  String contactsReportPage(int page, int total) {
    return 'Trang $page/$total';
  }

  @override
  String get contactsReportPeriod => 'Kỳ báo cáo';

  @override
  String get contactsReportEmptyBody => 'Báo cáo này chưa có nội dung hoặc phản hồi.';

  @override
  String get contactsReports => 'Báo cáo';

  @override
  String get contactsSaved => 'Đã lưu.';

  @override
  String get contactsSchedule => 'Lịch';

  @override
  String get contactsSections => 'Mục';

  @override
  String get contactsSearchHint => 'Tìm liên hệ theo tên, email hoặc số điện thoại';

  @override
  String get contactsStartDate => 'Ngày bắt đầu';

  @override
  String get contactsStructure => 'Cơ cấu';

  @override
  String get contactsTagColor => 'Màu';

  @override
  String get contactsTagName => 'Tên thẻ';

  @override
  String get contactsTagNameHint => 'ví dụ: Sơ cấp';

  @override
  String get contactsTags => 'Thẻ';

  @override
  String get contactsTitle => 'Danh bạ';

  @override
  String get contactsTutoring => 'Phụ đạo';

  @override
  String get contactsWorkforce => 'Nhân sự';

  @override
  String get contactsWorkspaceAttendance => 'Điểm danh';

  @override
  String get crmAddFeedback => 'Thêm phản hồi';

  @override
  String get crmAddress => 'Địa chỉ';

  @override
  String get crmArchived => 'Đã lưu trữ';

  @override
  String get crmArchivedUntil => 'Lưu trữ đến';

  @override
  String crmAuditActivity(String action, String subject) {
    return '$action · $subject';
  }

  @override
  String get crmAuditActor => 'Người thực hiện';

  @override
  String get crmAuditAffectedUser => 'Người dùng bị ảnh hưởng';

  @override
  String crmAuditBy(String actor) {
    return 'Bởi $actor';
  }

  @override
  String get crmAuditEmptyValue => 'Trống';

  @override
  String get crmAuditEvent => 'Sự kiện nhật ký';

  @override
  String get crmAuditRange => 'Khoảng thời gian';

  @override
  String get crmAuditSource => 'Nguồn';

  @override
  String get crmAuditSystem => 'Hệ thống';

  @override
  String get crmAuditTab => 'Nhật ký';

  @override
  String get crmAuditUnknownTime => 'Không rõ thời gian';

  @override
  String crmAuditValueChange(String before, String after) {
    return 'Từ $before thành $after';
  }

  @override
  String get crmBillingUnavailable => 'Không thể truy cập hóa đơn';

  @override
  String get crmBirthday => 'Ngày sinh';

  @override
  String get crmBulkMerge => 'Gộp các cặp đã xem xét';

  @override
  String crmBulkMergeConfirm(int count) {
    return 'Gộp $count cặp trùng lặp vào các liên hệ được chọn để giữ lại?';
  }

  @override
  String crmBulkMergeProgress(int completed, int total) {
    return 'Đã xác nhận $completed/$total lượt gộp.';
  }

  @override
  String crmBulkMergeStopped(int completed, int total) {
    return 'Đã dừng sau $completed/$total lượt gộp được xác nhận. Đóng bảng này và kiểm tra lại liên hệ trùng lặp trước khi thử lại.';
  }

  @override
  String get crmContactAccountCreate => 'Tạo lời mời';

  @override
  String get crmContactAccountInvitation => 'Mời chủ tài khoản liên kết';

  @override
  String get crmContactAccountInvitationInstructions => 'Chọn tài khoản trong không gian làm việc sẽ xác nhận liên kết này.';

  @override
  String get crmContactAccountNone => 'Không có tài khoản phù hợp';

  @override
  String get crmContactAccountRevoke => 'Thu hồi lời mời';

  @override
  String get crmContactAccountRevokeConfirm => 'Hủy lời mời đang hoạt động cho liên hệ này?';

  @override
  String get crmContactAccountUnlink => 'Hủy liên kết tài khoản';

  @override
  String get crmContactAccountUnlinkConfirm => 'Xóa liên kết của tài khoản này với liên hệ?';

  @override
  String get crmContactAccountSearch => 'Tìm tài khoản trong không gian làm việc';

  @override
  String get crmContactAccountShare => 'Chia sẻ lời mời';

  @override
  String get crmContactAccountShareInstructions => 'Chia sẻ lời mời với chủ tài khoản đã chọn. Họ phải đăng nhập và xác nhận.';

  @override
  String get crmContactAccountUnavailable => 'Không thể hoàn tất lời mời. Hãy kiểm tra liên hệ và tài khoản đã chọn trước khi thử lại.';

  @override
  String get crmCreateUser => 'Tạo người dùng';

  @override
  String get crmCsvExportFields => 'Cột CSV';

  @override
  String get crmCsvExportStatus => 'Trạng thái liên hệ';

  @override
  String get crmCsvIncomplete => 'Chưa xác nhận được bản xuất đầy đủ. Hãy tải lại Danh bạ hoặc thu hẹp lựa chọn rồi thử lại.';

  @override
  String get crmCsvPromotionCount => 'Số ưu đãi đã liên kết';

  @override
  String get crmCsvPromotionNames => 'Tên các ưu đãi đã liên kết';

  @override
  String get crmCsvInvalid => 'Không thể đọc tệp CSV. Hãy kiểm tra mã hóa và các trường trong dấu ngoặc kép.';

  @override
  String crmCsvPage(int page, int total) {
    return 'Trang $page/$total';
  }

  @override
  String crmCsvSkipped(int count) {
    return 'Đã bỏ qua $count hàng không hợp lệ hoặc trùng lặp.';
  }

  @override
  String get crmDeleteUserConfirm => 'Xóa người dùng này?';

  @override
  String get crmDeleteUserSuccess => 'Đã xóa người dùng.';

  @override
  String get crmDetectDuplicates => 'Phát hiện trùng lặp';

  @override
  String get crmDisplayName => 'Tên hiển thị';

  @override
  String crmDuplicateResults(int count) {
    return 'Tìm thấy $count cụm trùng lặp';
  }

  @override
  String get crmEmptyAudit => 'Không có sự kiện nhật ký nào';

  @override
  String get crmEmptyUsers => 'Không tìm thấy người dùng';

  @override
  String get crmExcludedGroups => 'Nhóm bị loại trừ';

  @override
  String get crmExportUsers => 'Xuất người dùng';

  @override
  String get crmFeedback => 'Phản hồi';

  @override
  String get crmFeedbackAction => 'Phản hồi';

  @override
  String crmFeedbackFor(String name) {
    return 'Phản hồi cho $name';
  }

  @override
  String get crmFullName => 'Họ và tên';

  @override
  String get crmGroup => 'Nhóm';

  @override
  String get crmGroupMembership => 'Tham gia nhóm';

  @override
  String get crmEthnicity => 'Dân tộc';

  @override
  String get crmEthnicityPlaceholder => 'Nhập dân tộc';

  @override
  String get crmGender => 'Giới tính';

  @override
  String get crmGenderFemale => 'Nữ';

  @override
  String get crmGenderMale => 'Nam';

  @override
  String get crmGenderOther => 'Khác';

  @override
  String get crmGenderUnset => 'Chưa xác định';

  @override
  String get crmAddGroupMember => 'Thêm';

  @override
  String get crmFindGroupMember => 'Tìm liên hệ để thêm';

  @override
  String get crmGroupMemberRole => 'Vai trò trong nhóm';

  @override
  String get crmGroupMembers => 'Thành viên nhóm';

  @override
  String get crmGroupMembersEmpty => 'Chưa có thành viên';

  @override
  String get crmNoGroupCandidates => 'Không có liên hệ phù hợp để thêm';

  @override
  String get crmGroupMembershipUnconfirmed => 'Chưa xác nhận được thay đổi. Hãy tải lại nhóm trước khi thử lại.';

  @override
  String get crmGroupStudent => 'Học viên';

  @override
  String get crmGroupTeacher => 'Giáo viên';

  @override
  String get crmRemoveGroupMember => 'Xóa';

  @override
  String crmRemoveGroupMemberConfirm(String contact) {
    return 'Xóa $contact khỏi nhóm này?';
  }

  @override
  String get crmGuestUser => 'Người dùng khách';

  @override
  String get crmImportEmpty => 'Không tìm thấy người dùng hợp lệ trong tệp này.';

  @override
  String crmImportPreview(int count) {
    return 'Sẵn sàng nhập $count người dùng';
  }

  @override
  String crmImportSuccess(int count) {
    return 'Đã nhập $count người dùng.';
  }

  @override
  String get crmImportUsers => 'Nhập người dùng';

  @override
  String get crmIncludedGroups => 'Nhóm được bao gồm';

  @override
  String get crmLinkStatus => 'Trạng thái liên kết';

  @override
  String get crmLinkedUser => 'Người dùng đã liên kết';

  @override
  String crmMergeBlocked(String kinds) {
    return 'Chưa thể hợp nhất liên hệ có những dữ liệu sau, liên hệ vẫn giữ nguyên: $kinds. Có thể hợp nhất lại sau một bản cập nhật.';
  }

  @override
  String crmMergeBlockedKind(String kind) {
    String _temp0 = intl.Intl.selectLogic(
      kind,
      {
        'absence_credits': 'lượt bù do vắng',
        'announcements': 'thông báo chủ đề',
        'bank_accounts': 'tài khoản ngân hàng',
        'bill_splits': 'hóa đơn chia sẻ',
        'calendar_guests': 'lời mời lịch',
        'email_history': 'lịch sử email',
        'mail_blocks': 'người gửi thư bị chặn',
        'parent_links': 'liên kết phụ huynh',
        'people': 'hồ sơ trong People',
        'post_history': 'lịch sử bài đăng',
        'profile_links': 'liên kết hồ sơ',
        'stock_owners': 'quyền sở hữu hàng tồn kho',
        'tutoring_records': 'dữ liệu phụ đạo',
        'tutoring_sessions': 'buổi phụ đạo',
        'other': 'dữ liệu liên kết khác',
      },
    );
    return '$_temp0';
  }

  @override
  String get crmMergeTarget => 'Bản ghi đích';

  @override
  String get crmMergeUsers => 'Gộp người dùng';

  @override
  String get crmNationalId => 'Số định danh';

  @override
  String get crmNationalIdPlaceholder => 'Nhập số định danh';

  @override
  String get crmNote => 'Ghi chú';

  @override
  String get crmPermissionDenied => 'Bạn không có quyền truy cập giao diện Danh bạ này.';

  @override
  String get crmOutstandingSubscriptions => 'Phí đăng ký còn phải trả';

  @override
  String get crmPhone => 'Số điện thoại';

  @override
  String get crmRequireAttention => 'Cần chú ý';

  @override
  String get crmSearchAuditHint => 'Tìm người thực hiện hoặc người dùng bị ảnh hưởng';

  @override
  String get crmSearchUsersHint => 'Tìm theo tên, email hoặc số điện thoại';

  @override
  String get crmStatus => 'Trạng thái';

  @override
  String get crmTitle => 'Danh bạ';

  @override
  String get crmUploadAvatar => 'Tải ảnh đại diện';

  @override
  String get crmUsersTab => 'Người dùng';

  @override
  String get dashboardActiveTasksLabel => 'Công việc đang hoạt động';

  @override
  String get dashboardAssignedToMe => 'Việc của tôi';

  @override
  String get dashboardEventAllDay => 'Cả ngày';

  @override
  String dashboardEventsMetric(Object count) {
    return '$count tiếp theo';
  }

  @override
  String get dashboardGreeting => 'Chào mừng trở lại!';

  @override
  String get dashboardMailInbox => 'Hộp thư Mail';

  @override
  String get dashboardNoAssignedTasks => 'Không có công việc đang hoạt động nào được giao cho bạn.';

  @override
  String get dashboardNoAssignedTasksDescription => 'Bạn đang khá trống. Công việc mới sẽ xuất hiện ở đây.';

  @override
  String get dashboardNoUpcomingEvents => 'Không có sự kiện có giờ cụ thể nào trong 7 ngày tới.';

  @override
  String get dashboardNoUpcomingEventsDescription => 'Lịch của bạn hiện khá thoáng.';

  @override
  String get dashboardNoUpcomingMeetings => 'Chưa có cuộc họp sắp tới';

  @override
  String get dashboardOpenCalendar => 'Mở';

  @override
  String get dashboardOpenTasks => 'Mở';

  @override
  String dashboardOverdueMetric(Object count) {
    return '$count quá hạn';
  }

  @override
  String get dashboardQuickActions => 'Thao tác nhanh';

  @override
  String get dashboardQuickLaunch => 'Mở nhanh';

  @override
  String get dashboardTaskNoDate => 'Không có hạn';

  @override
  String get dashboardTaskOverdue => 'Quá hạn';

  @override
  String get dashboardTaskToday => 'Hôm nay';

  @override
  String get dashboardTaskTomorrow => 'Ngày mai';

  @override
  String get dashboardTaskUpcoming => 'Sắp tới';

  @override
  String dashboardTasksMetric(Object count) {
    return '$count đang hoạt động';
  }

  @override
  String get dashboardTodayTitle => 'Tổng quan hôm nay';

  @override
  String get dashboardUntitledEvent => 'Sự kiện chưa đặt tên';

  @override
  String get dashboardUpcomingEvents => 'Sự kiện sắp tới';

  @override
  String get dashboardUpcomingMeetings => 'Cuộc họp sắp tới';

  @override
  String get desktopUpdateAutoDownload => 'Tự động tải bản cập nhật';

  @override
  String get desktopUpdateAutoInstall => 'Tự động cài khi mở ứng dụng';

  @override
  String get desktopUpdateCancel => 'Hủy lịch cập nhật';

  @override
  String get desktopUpdateCheck => 'Kiểm tra và tải bản cập nhật';

  @override
  String get desktopUpdateCheckFailed => 'Không thể kiểm tra hoặc tải bản cập nhật. Hãy thử lại sau.';

  @override
  String get desktopUpdateChecking => 'Đang kiểm tra bản cập nhật…';

  @override
  String get desktopUpdateContinue => 'Tiếp tục mà không cài đặt';

  @override
  String get desktopUpdateCurrent => 'Bạn đang dùng phiên bản Tuturuuu mới nhất.';

  @override
  String get desktopUpdateDismiss => 'Ẩn thông báo cập nhật';

  @override
  String get desktopUpdateDownloading => 'Đang tải bản cập nhật…';

  @override
  String get desktopUpdateFailed => 'Không thể cài đặt bản cập nhật. Bạn vẫn có thể dùng phiên bản hiện tại.';

  @override
  String get desktopUpdateInstall => 'Cài đặt và khởi động lại';

  @override
  String get desktopUpdateInstalling => 'Đang cài đặt bản cập nhật…';

  @override
  String get desktopUpdateManual => 'Tải xuống thủ công';

  @override
  String get desktopUpdateNextLaunch => 'Cài đặt vào lần mở tiếp theo';

  @override
  String get desktopUpdateOffline => 'Kết nối lại mạng để kiểm tra bản cập nhật.';

  @override
  String get desktopUpdatePermission => 'Hệ thống có thể yêu cầu cấp quyền.';

  @override
  String desktopUpdateReady(String version) {
    return 'Tuturuuu $version đã sẵn sàng để cài đặt.';
  }

  @override
  String get desktopUpdateSaveFailed => 'Không thể lưu tùy chọn cập nhật. Hãy thử lại.';

  @override
  String get desktopUpdateScheduled => 'Đã lên lịch cập nhật cho lần mở ứng dụng tiếp theo.';

  @override
  String get desktopUpdateTitle => 'Cập nhật ứng dụng máy tính';

  @override
  String get desktopUpdateUnsigned => 'Bạn cần cài đặt thủ công các bản cập nhật Windows chưa ký.';

  @override
  String get desktopUpdateWindowsManual => 'Windows không thể xác minh nhà phát hành. Hãy kiểm tra bản phát hành trước khi cài đặt thủ công.';

  @override
  String get deviceMfaActionFailed => 'Không thể hoàn tất bước này';

  @override
  String get deviceMfaCancelled => 'Xác minh thiết bị đã bị hủy. Hãy thử lại và xác nhận bằng Face ID, vân tay hoặc mật mã thiết bị.';

  @override
  String get deviceMfaClose => 'Đóng trình xác thực';

  @override
  String get deviceMfaCodeHint => 'Nhập mã này trên thiết bị khác. Mã thay đổi mỗi 30 giây.';

  @override
  String get deviceMfaCurrentDevice => 'Thiết bị này';

  @override
  String get deviceMfaDefaultName => 'Tuturuuu di động';

  @override
  String get deviceMfaDeny => 'Từ chối yêu cầu';

  @override
  String get deviceMfaDescription => 'Dùng thiết bị này để xác minh đăng nhập, xem mã dùng một lần hoặc phê duyệt thiết bị khác.';

  @override
  String get deviceMfaEnroll => 'Đăng ký thiết bị này';

  @override
  String get deviceMfaEnrollWarning => 'Giữ một trình xác thực khác để dự phòng. Sau khi đăng ký, bạn có thể cần đăng nhập lại trên các thiết bị khác. Khóa bí mật chỉ được lưu trong bộ nhớ bảo mật của thiết bị này.';

  @override
  String get deviceMfaError => 'Không thể hoàn tất xác minh. Kiểm tra kết nối và trình xác thực rồi thử lại.';

  @override
  String get deviceMfaExistingRequired => 'Xác minh bằng trình xác thực hiện có khi đăng nhập tài khoản, rồi quay lại đây để hoàn tất thiết lập.';

  @override
  String get deviceMfaExpired => 'Yêu cầu đã hết hạn. Hãy bắt đầu lại trên thiết bị khác.';

  @override
  String get deviceMfaHideCode => 'Ẩn mã';

  @override
  String get deviceMfaLockHint => 'Chỉ thiết bị đã đăng ký mới có thể phê duyệt đăng nhập. Mở khóa tại đây trước khi đăng ký thiết bị khác.';

  @override
  String get deviceMfaLockRecoveryHint => 'Hãy đăng ký thêm một thiết bị tin cậy trước khi khóa. Nếu mất tất cả thiết bị tin cậy, bạn không thể mở khóa cài đặt này từ thiết bị mới.';

  @override
  String get deviceMfaLockTitle => 'Khóa đăng ký mới';

  @override
  String get deviceMfaLocked => 'Đăng ký mới đã bị khóa. Mở cài đặt này trên một thiết bị tin cậy để mở khóa.';

  @override
  String get deviceMfaManage => 'Thiết lập xác thực';

  @override
  String get deviceMfaName => 'Tên thiết bị';

  @override
  String get deviceMfaNeedBackup => 'Đăng ký thêm một thiết bị tin cậy trước khi khóa đăng ký mới.';

  @override
  String get deviceMfaNoRequests => 'Không có yêu cầu đăng nhập. Hãy đăng nhập trên thiết bị khác.';

  @override
  String get deviceMfaNotNow => 'Để sau';

  @override
  String get deviceMfaNumberHint => 'Nhập số gồm sáu chữ số hiển thị trên thiết bị bạn đang đăng nhập. Chỉ phê duyệt yêu cầu do bạn tạo.';

  @override
  String get deviceMfaNumberTitle => 'Bạn đang đăng nhập?';

  @override
  String get deviceMfaOffline => 'Không thể kết nối với Tuturuuu. Kiểm tra kết nối và thử lại.';

  @override
  String get deviceMfaPending => 'Chưa hoàn tất thiết lập';

  @override
  String get deviceMfaQrPaste => 'Nhập liên kết đăng nhập';

  @override
  String get deviceMfaQrPasteHint => 'Dán liên kết QR đăng nhập Tuturuuu từ thiết bị khác.';

  @override
  String get deviceMfaRateLimited => 'Bạn đã thử quá nhiều lần. Hãy đợi một phút rồi thử lại.';

  @override
  String get deviceMfaReady => 'Thiết bị này đã được đăng ký';

  @override
  String get deviceMfaRemove => 'Gỡ trình xác thực này';

  @override
  String get deviceMfaRemoveDeviceHint => 'Thiết bị này sẽ không thể phê duyệt đăng nhập hoặc tạo mã hợp lệ nữa.';

  @override
  String get deviceMfaRemoveHint => 'Thiết bị này sẽ ngừng tạo mã hợp lệ. Hãy đảm bảo bạn còn phương thức đăng nhập khác.';

  @override
  String get deviceMfaRemoveTrusted => 'Xóa thiết bị tin cậy';

  @override
  String get deviceMfaReview => 'Xem yêu cầu đăng nhập';

  @override
  String get deviceMfaSessionExpired => 'Không thể xác minh phiên đăng nhập. Hãy đăng nhập lại trước khi thay đổi trình xác thực.';

  @override
  String get deviceMfaShowCode => 'Hiện mã xác minh';

  @override
  String get deviceMfaSuggestBody => 'Phê duyệt đăng nhập bằng xác minh thiết bị và tạo mã cho thiết bị khác. Bạn có thể quản lý thiết bị tin cậy trong cài đặt bảo mật.';

  @override
  String get deviceMfaSuggestTitle => 'Dùng thiết bị này để xác thực?';

  @override
  String get deviceMfaTitle => 'Trình xác thực trên thiết bị';

  @override
  String get deviceMfaTrustedTitle => 'Thiết bị xác thực tin cậy';

  @override
  String get deviceMfaUnavailable => 'Đăng ký trình xác thực tạm thời không khả dụng. Hãy thử lại sau ít phút.';

  @override
  String get deviceMfaUseDevice => 'Xác minh bằng thiết bị này';

  @override
  String get deviceMfaVerifyReason => 'Xác minh danh tính để dùng trình xác thực Tuturuuu';

  @override
  String get deviceMfaWorking => 'Đang kiểm tra bảo mật thiết bị…';

  @override
  String get deviceMfaHubSubtitle => 'Phê duyệt đăng nhập và hiện mã';

  @override
  String get deviceMfaNotRegisteredTitle => 'Thiết bị này chưa được đăng ký';

  @override
  String deviceMfaTrustedSummary(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count thiết bị tin cậy',
    );
    return '$_temp0';
  }

  @override
  String deviceMfaAddedOn(String date) {
    return 'Đã thêm $date';
  }

  @override
  String get deviceMfaRegistrationSection => 'Đăng ký';

  @override
  String get deviceMfaBackupCalloutTitle => 'Giữ thêm một thiết bị tin cậy';

  @override
  String get deviceMfaRemoveConfirmTitle => 'Gỡ trình xác thực này?';

  @override
  String deviceMfaRemoveTrustedNamed(String device) {
    return 'Xóa $device';
  }

  @override
  String deviceMfaRemoveTrustedConfirmTitle(String device) {
    return 'Xóa $device?';
  }

  @override
  String deviceMfaCodeChangesIn(int seconds) {
    String _temp0 = intl.Intl.pluralLogic(
      seconds,
      locale: localeName,
      other: 'Đổi sau $seconds giây',
    );
    return '$_temp0';
  }

  @override
  String get documentsBlockBibliography => 'Tài liệu tham khảo';

  @override
  String get documentsBlockEditOnWeb => 'Chỉnh sửa trên web';

  @override
  String get documentsBlockToggle => 'Khối thu gọn';

  @override
  String get documentsBlockUnsupported => 'Khối chỉ có trên web';

  @override
  String get documentsBlockVideo => 'Video YouTube';

  @override
  String get documentsColorNone => 'Không màu';

  @override
  String get documentsContentHint => 'Bắt đầu viết...';

  @override
  String get documentsCreated => 'Đã tạo tài liệu.';

  @override
  String get documentsDelete => 'Xóa tài liệu';

  @override
  String get documentsDeleteConfirm => 'Xóa tài liệu này? Thao tác này không thể hoàn tác.';

  @override
  String get documentsDeleted => 'Đã xóa tài liệu.';

  @override
  String get documentsDocumentName => 'Tên tài liệu';

  @override
  String get documentsEditor => 'Trình soạn thảo';

  @override
  String get documentsEmptyDescription => 'Chưa có tài liệu nào. Tạo một tài liệu để ghi lại quyết định, ghi chú hoặc kế hoạch.';

  @override
  String get documentsEmptyFiltered => 'Không có tài liệu nào khớp với bộ lọc.';

  @override
  String get documentsFilterAll => 'Tất cả';

  @override
  String get documentsFilterPrivate => 'Riêng tư';

  @override
  String get documentsFilterPublic => 'Công khai';

  @override
  String get documentsFormatAlignCenter => 'Căn giữa';

  @override
  String get documentsFormatAlignLeft => 'Căn trái';

  @override
  String get documentsFormatAlignRight => 'Căn phải';

  @override
  String get documentsFormatBold => 'Đậm';

  @override
  String get documentsFormatBullets => 'Danh sách';

  @override
  String get documentsFormatChecklist => 'Danh sách việc';

  @override
  String get documentsFormatCode => 'Mã nội dòng';

  @override
  String get documentsFormatCodeBlock => 'Khối mã';

  @override
  String get documentsFormatDivider => 'Đường kẻ';

  @override
  String get documentsFormatHeading1 => 'Tiêu đề 1';

  @override
  String get documentsFormatHeading2 => 'Tiêu đề 2';

  @override
  String get documentsFormatHeading3 => 'Tiêu đề 3';

  @override
  String get documentsFormatHighlight => 'Tô sáng';

  @override
  String get documentsFormatIndent => 'Thụt lề';

  @override
  String get documentsFormatItalic => 'Nghiêng';

  @override
  String get documentsFormatLink => 'Liên kết';

  @override
  String get documentsFormatNumbers => 'Danh sách số';

  @override
  String get documentsFormatOutdent => 'Giảm thụt lề';

  @override
  String get documentsFormatQuote => 'Khối trích dẫn';

  @override
  String get documentsFormatRedo => 'Làm lại';

  @override
  String get documentsFormatStrike => 'Gạch ngang';

  @override
  String get documentsFormatSubscript => 'Chỉ số dưới';

  @override
  String get documentsFormatSuperscript => 'Chỉ số trên';

  @override
  String get documentsFormatTextColor => 'Màu chữ';

  @override
  String get documentsFormatUnderline => 'Gạch chân';

  @override
  String get documentsFormatUndo => 'Hoàn tác';

  @override
  String get documentsImageDelete => 'Xóa hình ảnh';

  @override
  String get documentsImageEdit => 'Chỉnh sửa hình ảnh';

  @override
  String get documentsImageSize => 'Kích thước';

  @override
  String get documentsImageView => 'Xem hình ảnh';

  @override
  String get documentsInlineCitation => 'Trích dẫn';

  @override
  String get documentsInlineUnsupported => 'Mục chỉ có trên web';

  @override
  String get documentsInsertCamera => 'Chụp ảnh';

  @override
  String get documentsInsertFile => 'Đính kèm tệp';

  @override
  String get documentsInsertImage => 'Hình ảnh';

  @override
  String get documentsInsertMention => 'Nhắc đến';

  @override
  String get documentsInsertTable => 'Bảng';

  @override
  String get documentsInsertVideo => 'Video';

  @override
  String get documentsLinkPlaceholder => 'https://';

  @override
  String get documentsLinkTitle => 'Liên kết';

  @override
  String get documentsMentionCustomDate => 'Chọn ngày';

  @override
  String get documentsMentionDates => 'Ngày';

  @override
  String get documentsMentionEmpty => 'Không có kết quả';

  @override
  String get documentsMentionNextMonth => 'Tháng sau';

  @override
  String get documentsMentionNextWeek => 'Tuần sau';

  @override
  String get documentsMentionPeople => 'Mọi người';

  @override
  String get documentsMentionProjects => 'Dự án';

  @override
  String get documentsMentionSearch => 'Tìm người, dự án và công việc';

  @override
  String get documentsMentionTasks => 'Công việc';

  @override
  String get documentsMentionToday => 'Hôm nay';

  @override
  String get documentsMentionTomorrow => 'Ngày mai';

  @override
  String get documentsMentionUntitledProject => 'Dự án chưa đặt tên';

  @override
  String get documentsMentionUntitledTask => 'Công việc chưa đặt tên';

  @override
  String get documentsMentionWorkspace => 'Không gian làm việc';

  @override
  String get documentsMentionWorkspaces => 'Không gian làm việc';

  @override
  String get documentsNewDocument => 'Tài liệu mới';

  @override
  String get documentsOwnerUnknown => 'Không rõ';

  @override
  String get documentsOwnerWorkspace => 'Không gian làm việc';

  @override
  String get documentsOwnerYou => 'Bạn';

  @override
  String get documentsPublic => 'Tài liệu công khai';

  @override
  String get documentsSaveError => 'Không lưu được';

  @override
  String get documentsSaved => 'Đã lưu';

  @override
  String get documentsSaving => 'Đang lưu';

  @override
  String get documentsSearchHint => 'Tìm tài liệu';

  @override
  String get documentsShare => 'Chia sẻ';

  @override
  String get documentsSort => 'Sắp xếp';

  @override
  String get documentsSortEdited => 'Sửa gần đây';

  @override
  String get documentsSortTitle => 'Tiêu đề';

  @override
  String get documentsSubtitle => 'Soạn thảo và duy trì tri thức workspace.';

  @override
  String get documentsTableAddColumn => 'Thêm cột';

  @override
  String get documentsTableAddRow => 'Thêm hàng';

  @override
  String get documentsTableColumns => 'Cột';

  @override
  String get documentsTableDelete => 'Xóa bảng';

  @override
  String get documentsTableEdit => 'Chỉnh sửa bảng';

  @override
  String get documentsTableHeaderRow => 'Hàng tiêu đề';

  @override
  String get documentsTableInsert => 'Chèn';

  @override
  String get documentsTableInsertTitle => 'Chèn bảng';

  @override
  String get documentsTableMergedCells => 'Ô đã gộp giữ nguyên bố cục. Bạn có thể sửa nội dung tại đây.';

  @override
  String get documentsTableRemoveColumn => 'Xóa cột cuối';

  @override
  String get documentsTableRemoveRow => 'Xóa hàng cuối';

  @override
  String get documentsTableRichCells => 'Ô có định dạng được giữ nguyên. Hãy chỉnh sửa chúng trên web.';

  @override
  String get documentsTableRows => 'Hàng';

  @override
  String get documentsTitle => 'Tài liệu';

  @override
  String get documentsUntitled => 'Chưa đặt tên';

  @override
  String get documentsUpdated => 'Đã lưu tài liệu.';

  @override
  String get documentsUploadFailed => 'Không thể tải tệp lên';

  @override
  String get documentsUploadFileTooLarge => 'Tệp tối đa 100 MB.';

  @override
  String get documentsUploadImageTooLarge => 'Hình ảnh tối đa 5 MB.';

  @override
  String get documentsUploadVideoTooLarge => 'Video tối đa 50 MB.';

  @override
  String get documentsUploading => 'Đang tải lên…';

  @override
  String get documentsVisibilityPrivate => 'Chỉ thành viên không gian làm việc';

  @override
  String get documentsVisibilityPublic => 'Bất kỳ ai có liên kết';

  @override
  String get downloadNetworkContinue => 'Tiếp tục';

  @override
  String get downloadNetworkUseWifi => 'Dùng Wi-Fi';

  @override
  String get downloadNetworkWarningBody => 'Tải xuống có thể dùng nhiều dữ liệu. Chọn Tiếp tục để cho phép dữ liệu di động hoặc Dùng Wi-Fi để chờ Wi-Fi.';

  @override
  String get downloadNetworkWarningTitle => 'Tải xuống bằng dữ liệu di động?';

  @override
  String get driveCopyPath => 'Sao chép đường dẫn';

  @override
  String get driveCreateFolder => 'Tạo thư mục';

  @override
  String driveDeleteManyConfirm(int count) {
    return 'Xóa $count mục đã chọn?';
  }

  @override
  String driveDeleteSelected(int count) {
    return 'Xóa mục đã chọn ($count)';
  }

  @override
  String get driveDeleteSingleConfirm => 'Xóa mục này?';

  @override
  String get driveDeleteSuccess => 'Đã xóa mục.';

  @override
  String get driveEmptyState => 'Thư mục này đang trống.';

  @override
  String get driveExportLinksTitle => 'Liên kết xuất';

  @override
  String get driveFilesLabel => 'Tệp';

  @override
  String get driveFolderCreated => 'Đã tạo thư mục.';

  @override
  String get driveFolderLabel => 'Thư mục';

  @override
  String get driveFolderName => 'Tên thư mục';

  @override
  String get driveFolderPath => 'Đường dẫn thư mục';

  @override
  String get driveGoUp => 'Lên trên';

  @override
  String get driveGridView => 'Dạng lưới';

  @override
  String get driveLimitLabel => 'Giới hạn';

  @override
  String get driveLinkCopied => 'Đã sao chép liên kết.';

  @override
  String get driveListView => 'Dạng danh sách';

  @override
  String get driveMoveConflict => 'Đã có mục trùng tên.';

  @override
  String get driveMoveHere => 'Di chuyển vào đây';

  @override
  String driveMoveLimit(int limit) {
    return 'Chọn tối đa $limit mục để di chuyển.';
  }

  @override
  String get driveMoveMissing => 'Không tìm thấy mục nguồn hoặc thư mục đích.';

  @override
  String get driveMoveNoFolders => 'Không có thư mục con';

  @override
  String driveMovePartial(int moved, int total, String reason) {
    return 'Đã di chuyển $moved/$total tệp. $reason';
  }

  @override
  String get driveMoveProvider => 'Nhà cung cấp lưu trữ của không gian làm việc này chưa hỗ trợ di chuyển mục.';

  @override
  String get driveMoveSizeUnknown => 'Không thể xác minh kích thước của một mục.';

  @override
  String get driveMoveSkipped => 'Đã bỏ qua do thao tác di chuyển dừng lại.';

  @override
  String driveMoveSummary(int moved, int total) {
    return 'Đã di chuyển $moved/$total mục';
  }

  @override
  String get driveMoveTitle => 'Di chuyển vào thư mục';

  @override
  String get driveMoveTooLarge => 'Hãy di chuyển ít mục hơn hoặc chọn thư mục nhỏ hơn.';

  @override
  String get driveMoveUncertain => 'Chưa xác định được kết quả. Kiểm tra cả hai thư mục trước khi thử lại.';

  @override
  String get drivePathCopied => 'Đã sao chép đường dẫn.';

  @override
  String get drivePermissionDenied => 'Bạn không có quyền quản lý Drive.';

  @override
  String get driveRenameHint => 'Tên mới';

  @override
  String get driveRenameSuccess => 'Đã đổi tên mục.';

  @override
  String get driveRootLabel => 'Gốc';

  @override
  String get driveSearchHint => 'Tìm tệp và thư mục';

  @override
  String get driveSortNameAsc => 'Tên (A-Z)';

  @override
  String get driveSortNameDesc => 'Tên (Z-A)';

  @override
  String get driveSortSize => 'Dung lượng lớn nhất';

  @override
  String get driveSortUpdated => 'Mới cập nhật';

  @override
  String get driveStorageUsage => 'Dung lượng lưu trữ';

  @override
  String get driveTitle => 'Drive';

  @override
  String get driveUploadFiles => 'Tải tệp lên';

  @override
  String get driveUsageLabel => 'Dung lượng';

  @override
  String get driveUsedLabel => 'Đã dùng';

  @override
  String get educationAddOption => 'Thêm đáp án';

  @override
  String get educationAttemptQuizSetLabel => 'Bộ câu hỏi';

  @override
  String get educationAttemptStatusCompleted => 'Hoàn thành';

  @override
  String get educationAttemptStatusIncomplete => 'Chưa hoàn thành';

  @override
  String get educationAttemptStatusLabel => 'Trạng thái';

  @override
  String get educationAttemptsLabel => 'Lượt làm bài';

  @override
  String get educationContinueLearning => 'Tiếp tục học';

  @override
  String get educationAttemptsSubtitle => 'Xem bài nộp, trạng thái hoàn thành và chi tiết câu trả lời của người học.';

  @override
  String get educationClearFilters => 'Xóa bộ lọc';

  @override
  String get educationCourseDescriptionLabel => 'Mô tả';

  @override
  String educationCourseModules(num count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count học phần',
    );
    return '$_temp0';
  }

  @override
  String get educationCourseNameLabel => 'Tên khóa học';

  @override
  String get educationCoursesLabel => 'Khóa học';

  @override
  String get educationCoursesSubtitle => 'Quản lý lộ trình học, mô tả và hồ sơ khóa học sẵn sàng cho module.';

  @override
  String get educationCreateCourse => 'Tạo khóa học';

  @override
  String get educationCreateFlashcard => 'Tạo flashcard';

  @override
  String get educationCreateQuiz => 'Tạo câu hỏi';

  @override
  String get educationCreateQuizSet => 'Tạo bộ câu hỏi';

  @override
  String educationDeleteCourseConfirm(String name) {
    return 'Xóa $name?';
  }

  @override
  String get educationDeleteFlashcardConfirm => 'Xóa flashcard này?';

  @override
  String get educationDeleteQuizConfirm => 'Xóa câu hỏi này?';

  @override
  String educationDeleteQuizSetConfirm(String name) {
    return 'Xóa $name?';
  }

  @override
  String get educationEditCourse => 'Chỉnh sửa khóa học';

  @override
  String get educationEditFlashcard => 'Chỉnh sửa flashcard';

  @override
  String get educationEditQuiz => 'Chỉnh sửa câu hỏi';

  @override
  String get educationEditQuizSet => 'Chỉnh sửa bộ câu hỏi';

  @override
  String get educationEmptyAttempts => 'Không có lượt làm bài nào phù hợp với bộ lọc hiện tại.';

  @override
  String get educationEmptyCourses => 'Chưa có khóa học nào.';

  @override
  String get educationEmptyFlashcards => 'Chưa có flashcard nào.';

  @override
  String get educationEmptyQuizSets => 'Chưa có bộ câu hỏi nào.';

  @override
  String get educationEmptyQuizzes => 'Chưa có câu hỏi nào.';

  @override
  String get educationFlashcardBackLabel => 'Mặt sau';

  @override
  String get educationFlashcardFrontLabel => 'Mặt trước';

  @override
  String get educationFlashcardShowAnswer => 'Xem đáp án';

  @override
  String get educationFlashcardShowPrompt => 'Xem câu hỏi';

  @override
  String get educationLibraryFlashcardsLabel => 'Flashcard';

  @override
  String get educationLibraryFlashcardsSubtitle => 'Tạo thẻ ghi nhớ nhanh với nội dung mặt trước và mặt sau.';

  @override
  String get educationLibraryLabel => 'Thư viện';

  @override
  String get educationLibraryQuizSetsLabel => 'Bộ câu hỏi';

  @override
  String get educationLibraryQuizSetsSubtitle => 'Sắp xếp bài đánh giá thành các bộ có thể tái sử dụng cho module và lượt làm bài.';

  @override
  String get educationLibraryQuizzesLabel => 'Câu hỏi';

  @override
  String get educationLibraryQuizzesSubtitle => 'Quản lý ngân hàng câu hỏi, đáp án và quy tắc đúng sai.';

  @override
  String get educationLibrarySubtitle => 'Quản lý tài nguyên đánh giá dùng chung cho thư viện học tập của workspace.';

  @override
  String get educationOverviewHighlightsTitle => 'Điểm nổi bật';

  @override
  String get educationOverviewLabel => 'Tổng quan';

  @override
  String get educationOverviewRecentAttemptsTitle => 'Lượt làm gần đây';

  @override
  String get educationOverviewRecentCoursesTitle => 'Khóa học gần đây';

  @override
  String get educationOverviewSubtitle => 'Theo dõi cấu trúc học tập, tài nguyên luyện tập và tiến độ người học trong một workspace di động.';

  @override
  String get educationPracticeTitle => 'Luyện tập';

  @override
  String get educationQuizOptionExplanationLabel => 'Giải thích';

  @override
  String educationQuizOptionLabel(int index) {
    return 'Đáp án $index';
  }

  @override
  String get educationQuizOptionValueLabel => 'Nội dung đáp án';

  @override
  String get educationQuizCheck => 'Kiểm tra';

  @override
  String get educationQuizCorrect => 'Đúng';

  @override
  String get educationQuizIncorrect => 'Chưa đúng';

  @override
  String get educationQuizLocalNote => 'Điểm này chỉ lưu trên máy này.';

  @override
  String get educationQuizSaved => 'Đã lưu vào các lần làm.';

  @override
  String educationCourseCompletion(int percent) {
    return 'Hoàn thành $percent%';
  }

  @override
  String get educationQuizQuestionLabel => 'Câu hỏi';

  @override
  String educationQuizScore(Object correct, Object total) {
    return '$correct/$total';
  }

  @override
  String get educationQuizSetNameLabel => 'Tên bộ câu hỏi';

  @override
  String get educationSearchCoursesHint => 'Tìm khóa học';

  @override
  String get educationSearchFlashcardsHint => 'Tìm flashcard';

  @override
  String get educationSearchQuizSetsHint => 'Tìm bộ câu hỏi';

  @override
  String get educationSearchQuizzesHint => 'Tìm câu hỏi';

  @override
  String get educationTitle => 'Education';

  @override
  String get emailLabel => 'Email';

  @override
  String get financeActivityClearSearch => 'Xóa tìm kiếm';

  @override
  String get financeActivityDefaultHint => 'Tìm kiếm và rà soát dòng tiền theo từng ngày.';

  @override
  String get financeActivityLabel => 'Hoạt động';

  @override
  String get financeActivitySearchEmptyBody => 'Hãy thử từ khóa khác, tên ví hoặc tên danh mục khác.';

  @override
  String get financeActivitySearchHint => 'Tìm kiếm đang mở. Lọc theo nơi chi tiêu, ví hoặc danh mục.';

  @override
  String financeActivitySearchResults(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Khớp $count giao dịch',
      one: 'Khớp 1 giao dịch',
      zero: 'Chưa có kết quả',
    );
    return '$_temp0';
  }

  @override
  String get financeAddAttachments => 'Thêm tệp đính kèm';

  @override
  String get financeAddFirstTransaction => 'Thêm giao dịch đầu tiên';

  @override
  String get financeAddTransaction => 'Thêm';

  @override
  String get financeAttachReceipt => 'Đính kèm hóa đơn';

  @override
  String get financeCloseTransactionForm => 'Đóng giao dịch mới';

  @override
  String get financeNewTransaction => 'Giao dịch mới';

  @override
  String get financeRecentIncomeEntries => 'Khoản thu gần đây';

  @override
  String get financeRecentExpenseEntries => 'Khoản chi gần đây';

  @override
  String financeTotalInCurrency(String currency) {
    return 'Tổng theo $currency';
  }

  @override
  String get financeTransactionDate => 'Ngày';

  @override
  String get financeTransactionNote => 'Ghi chú';

  @override
  String get financeTransactionNotePlaceholder => 'Thêm ghi chú';

  @override
  String get financeTransactionSaved => 'Đã lưu giao dịch';

  @override
  String get financeAmount => 'Số tiền';

  @override
  String financeAttachmentCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Đã chọn $count tệp',
      one: 'Đã chọn 1 tệp',
      zero: 'Chưa chọn tệp nào',
    );
    return '$_temp0';
  }

  @override
  String get financeAttachmentEmpty => 'Chưa chọn tệp đính kèm';

  @override
  String financeAttachmentHint(int count, String size) {
    return 'Đính kèm tối đa $count tệp. Mỗi tệp tối đa $size.';
  }

  @override
  String get financeAttachmentLimitReached => 'Đã đạt giới hạn tệp đính kèm';

  @override
  String financeAttachmentRejected(int count, String size) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tệp quá lớn hoặc vượt giới hạn. Mỗi tệp tối đa $size.',
      one: '1 tệp quá lớn. Tối đa $size.',
    );
    return '$_temp0';
  }

  @override
  String financeAttachmentUploadFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tệp đính kèm tải lên thất bại',
      one: '1 tệp đính kèm tải lên thất bại',
    );
    return '$_temp0';
  }

  @override
  String financeAttachmentUploadSuccess(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Đã tải lên $count tệp đính kèm',
      one: 'Đã tải lên 1 tệp đính kèm',
    );
    return '$_temp0';
  }

  @override
  String get financeAttachmentUploaded => 'Đã tải lên';

  @override
  String get financeAttachmentUploading => 'Đang tải lên...';

  @override
  String get financeAttachments => 'Tệp đính kèm';

  @override
  String get financeBasic => 'Cơ bản';

  @override
  String get financeCategories => 'Danh mục';

  @override
  String get financeCategory => 'Danh mục';

  @override
  String get financeCategoryDialogSubtitle => 'Xác định cách danh mục này hiển thị và nó là thu hay chi.';

  @override
  String get financeCategoryNameRequired => 'Vui lòng nhập tên danh mục';

  @override
  String get financeCheckpointsActualBalance => 'Số dư thực tế';

  @override
  String financeCheckpointsActualBalanceWithCurrency(String currency) {
    return 'Số dư thực tế ($currency)';
  }

  @override
  String get financeCheckpointsActualDelta => 'Chênh lệch thực tế';

  @override
  String get financeCheckpointsAmountRequired => 'Nhập số dư thực tế hợp lệ';

  @override
  String get financeCheckpointsBalancePlaceholder => 'Nhập số dư';

  @override
  String get financeCheckpointsBatchDescription => 'Nhập số dư thực tế cho từng ví bạn muốn kiểm tra tại cùng một thời điểm.';

  @override
  String get financeCheckpointsBatchRecord => 'Kiểm tra tất cả ví';

  @override
  String get financeCheckpointsBatchSaved => 'Đã lưu điểm kiểm tra ví';

  @override
  String get financeCheckpointsCategory => 'Danh mục';

  @override
  String get financeCheckpointsCheckedAt => 'Thời điểm kiểm tra';

  @override
  String get financeCheckpointsCheckedAtRequired => 'Nhập thời điểm kiểm tra hợp lệ';

  @override
  String get financeCheckpointsCreateAdjustment => 'Tạo giao dịch điều chỉnh';

  @override
  String get financeCheckpointsCreateReconciliation => 'Tạo đối chiếu';

  @override
  String get financeCheckpointsCurrentVariance => 'Chênh lệch hiện tại';

  @override
  String get financeCheckpointsDelete => 'Xóa điểm kiểm tra';

  @override
  String get financeCheckpointsDeleteDescription => 'Xóa điểm kiểm tra này và tính lại dòng kiểm tra của ví.';

  @override
  String get financeCheckpointsDeleted => 'Đã xóa điểm kiểm tra';

  @override
  String get financeCheckpointsDescription => 'Ghi số dư thực tế, so sánh biến động sổ cái và xử lý chênh lệch giữa các lần kiểm tra.';

  @override
  String get financeCheckpointsDescriptionLabel => 'Mô tả';

  @override
  String get financeCheckpointsEdit => 'Chỉnh sửa điểm kiểm tra';

  @override
  String get financeCheckpointsEntriesRequired => 'Nhập ít nhất một số dư ví';

  @override
  String get financeCheckpointsLatest => 'Điểm kiểm tra mới nhất';

  @override
  String get financeCheckpointsLedgerBalance => 'Số dư sổ cái';

  @override
  String get financeCheckpointsLedgerDelta => 'Chênh lệch sổ cái';

  @override
  String get financeCheckpointsNoCategory => 'Không có danh mục';

  @override
  String get financeCheckpointsNoCheckpoint => 'Chưa có điểm kiểm tra';

  @override
  String get financeCheckpointsNoCheckpointDetail => 'Ghi một điểm kiểm tra để bắt đầu theo dõi số dư đã kiểm tra.';

  @override
  String get financeCheckpointsNoCheckpointShort => 'Chưa có điểm kiểm tra';

  @override
  String get financeBillSplitNew => 'Chia hóa đơn mới';

  @override
  String get financeBillSplitName => 'Tên hóa đơn';

  @override
  String get financeBillSplitNamePlaceholder => 'Ví dụ: Bữa tối';

  @override
  String get financeBillSplitMethod => 'Cách chia hóa đơn';

  @override
  String get financeBillSplitEqual => 'Chia đều';

  @override
  String get financeBillSplitExact => 'Chia theo số tiền';

  @override
  String get financeBillSplitPercentage => 'Chia theo tỷ lệ phần trăm';

  @override
  String financeBillSplitExactShare(String name, String currency) {
    return 'Phần của $name ($currency)';
  }

  @override
  String financeBillSplitPercentageShare(String name) {
    return 'Phần của $name (%)';
  }

  @override
  String get financeBillSplitExactTotal => 'Nhập phần của từng người tham gia sao cho tổng bằng số tiền của hóa đơn.';

  @override
  String get financeBillSplitPercentageTotal => 'Nhập tỷ lệ của từng người tham gia sao cho tổng bằng 100%.';

  @override
  String financeBillSplitAmount(String currency) {
    return 'Tổng ($currency)';
  }

  @override
  String get financeBillSplitPeopleEmpty => 'Tìm liên hệ hoặc thành viên trong không gian làm việc.';

  @override
  String get financeBillSplitAddPerson => 'Thêm người';

  @override
  String get financeBillSplitUnnamed => 'Người chưa có tên';

  @override
  String get financeBillSplitPayer => 'Người trả';

  @override
  String get financeBillSplitPreview => 'Xem trước';

  @override
  String get financeBillSplitComment => 'Thêm bình luận';

  @override
  String get financeBillSplitPaid => 'Tôi đã trả';

  @override
  String get financeBillSplitConfirm => 'Xác nhận';

  @override
  String get financeBillSplitActivity => 'Hoạt động';

  @override
  String get financeBillSplitPending => 'Đang chờ xác nhận';

  @override
  String get financeBillSplitConfirmed => 'Đã xác nhận';

  @override
  String get financeBillSplitAttachProof => 'Đính kèm bằng chứng (tối đa 256 KB)';

  @override
  String get financeBillSplitProofAttached => 'Đã đính kèm bằng chứng';

  @override
  String get financeBillSplitProofUnavailable => 'Hãy chọn ảnh PNG, JPEG hoặc WebP tối đa 256 KB.';

  @override
  String get financeBillSplitViewProof => 'Xem bằng chứng thanh toán';

  @override
  String get financeBillSplits => 'Chia hóa đơn';

  @override
  String get financeBillSplitsEmpty => 'Chưa có hóa đơn được chia';

  @override
  String get financeBillSplitsUnavailable => 'Không thể mở chia hóa đơn';

  @override
  String get financeBillSplitCopyLink => 'Sao chép liên kết yêu cầu đăng nhập';

  @override
  String get financeBillSplitLinkCopied => 'Đã sao chép liên kết';

  @override
  String get financeBillSplitViewSettlement => 'Xem phương án thanh toán';

  @override
  String get financeBillSplitBalances => 'Số dư';

  @override
  String get financeBillSplitSettlement => 'Thanh toán';

  @override
  String get financeBillSplitSuggested => 'Gợi ý thanh toán';

  @override
  String get financeBillSplitNoTransfers => 'Không có khoản cần chuyển';

  @override
  String financeBillSplitPays(String from, String to) {
    return '$from trả cho $to';
  }

  @override
  String get financeCheckpointsNoWallets => 'Không có ví khả dụng';

  @override
  String get financeCheckpointsNoWalletsDetail => 'Tạo ví trước khi ghi điểm kiểm tra tài chính.';

  @override
  String get financeCheckpointsNote => 'Ghi chú';

  @override
  String get financeCheckpointsNotePlaceholder => 'Ngữ cảnh tùy chọn cho điểm kiểm tra này';

  @override
  String get financeCheckpointsOverviewHint => 'Ghi số dư thực tế và xem các khoảng kiểm tra còn lệch.';

  @override
  String get financeCheckpointsReconcile => 'Đối chiếu';

  @override
  String financeCheckpointsReconcileDefaultDescription(String wallet) {
    return 'Đối chiếu ví $wallet';
  }

  @override
  String get financeCheckpointsReconcileDescription => 'Tạo giao dịch điều chỉnh không đưa vào báo cáo cho chênh lệch có dấu trong khoảng này.';

  @override
  String get financeCheckpointsReconciliationClean => 'Điểm kiểm tra đã khớp';

  @override
  String get financeCheckpointsReconciliationCreated => 'Đã tạo giao dịch đối chiếu';

  @override
  String get financeCheckpointsRecord => 'Ghi điểm kiểm tra';

  @override
  String financeCheckpointsRecordDescription(String wallet) {
    return 'Lưu số dư thực tế đang hiển thị trong $wallet.';
  }

  @override
  String get financeCheckpointsSaveReview => 'Lưu mốc kiểm tra';

  @override
  String get financeCheckpointsSaved => 'Đã lưu điểm kiểm tra';

  @override
  String get financeCheckpointsSharedNote => 'Ghi chú chung';

  @override
  String get financeCheckpointsShortLabel => 'Kiểm tra';

  @override
  String get financeCheckpointsTimeline => 'Dòng thời gian điểm kiểm tra';

  @override
  String get financeCheckpointsTitle => 'Điểm kiểm tra ví';

  @override
  String get financeCheckpointsTransactionCountHint => 'Số lượng giao dịch dựa trên hoạt động sổ cái trong từng khoảng.';

  @override
  String get financeCheckpointsVariance => 'Chênh lệch';

  @override
  String financeCheckpointsVarianceValue(String value) {
    return 'Chênh lệch: $value';
  }

  @override
  String get financeCheckpointsWalletsSubtitle => 'Chọn ví để xem điểm kiểm tra mới nhất và các khoảng đối chiếu.';

  @override
  String get financeCheckpointsWalletsTitle => 'Kiểm tra ví';

  @override
  String get financeCheckpointsWindows => 'Khoảng đối chiếu';

  @override
  String get financeCheckpointsWindowsSubtitle => 'Mỗi khoảng so sánh biến động thực tế với biến động sổ cái giữa hai điểm kiểm tra.';

  @override
  String get financeConfidentialAmount => 'Ẩn số tiền';

  @override
  String get financeConfidentialCategory => 'Ẩn danh mục';

  @override
  String get financeConfidentialDescription => 'Ẩn mô tả';

  @override
  String get financeCreateCategory => 'Tạo danh mục';

  @override
  String get financeCreateFirstWallet => 'Tạo ví đầu tiên';

  @override
  String get financeCreateTag => 'Tạo thẻ';

  @override
  String get financeCreateTransaction => 'Tạo giao dịch';

  @override
  String get financeCreateWallet => 'Tạo ví';

  @override
  String get financeCurrencyPickerSubtitle => 'Chọn mã tiền tệ phù hợp nhất với cách ví này được theo dõi.';

  @override
  String get financeDeleteCategory => 'Xóa danh mục';

  @override
  String get financeDeleteCategoryConfirm => 'Xóa danh mục này? Chỉ xóa được danh mục không còn được dùng.';

  @override
  String get financeDeleteCategoryInUse => 'Danh mục này vẫn đang được dùng nên không thể xóa. Hãy chuyển các giao dịch và ngân sách sang danh mục khác trước. Danh mục đã dùng trong hóa đơn thì không thể xóa. Một số mục có thể nằm trong ví mà bạn không xem được.';

  @override
  String get financeDeletePaymentHasInvoice => 'Giao dịch này, hoặc giao dịch ở đầu kia của khoản chuyển tiền, thuộc về một hóa đơn nên không thể xóa riêng. Hãy mở hóa đơn để sửa hoặc xóa.';

  @override
  String get financeDeleteTag => 'Xóa thẻ';

  @override
  String get financeDeleteTagConfirm => 'Xóa thẻ này?';

  @override
  String get financeDeleteTransaction => 'Xóa giao dịch';

  @override
  String get financeDeleteTransactionConfirm => 'Xóa giao dịch này? Nếu giao dịch này thanh toán một khoản nợ hoặc cho vay, khoản thanh toán đó cũng sẽ bị xóa khỏi khoản nợ hoặc cho vay.';

  @override
  String get financeDeleteTransferConfirm => 'Xóa chuyển khoản này ở cả hai ví? Nếu một trong hai giao dịch thanh toán một khoản nợ hoặc cho vay, khoản thanh toán đó cũng sẽ bị xóa khỏi khoản nợ hoặc cho vay.';

  @override
  String get financeDeleteWallet => 'Xóa ví';

  @override
  String get financeDeleteWalletConfirm => 'Xóa ví này? Tất cả giao dịch, ngân sách, giao dịch định kỳ, cài đặt lãi suất, cài đặt thẻ tín dụng, điểm kiểm tra, liên kết SePay và quyền truy cập theo vai trò của ví cũng sẽ bị xóa.';

  @override
  String get financeDeleteWalletHasDebtPayments => 'Ví này có khoản thanh toán nợ hoặc cho vay nên không thể xóa. Hãy lưu trữ ví này ở trang Điểm kiểm tra ví.';

  @override
  String get financeDeleteWalletHasInvoices => 'Ví này có hóa đơn hoặc khoản thanh toán hóa đơn nên không thể xóa. Hãy lưu trữ ví này ở trang Điểm kiểm tra ví.';

  @override
  String get financeDeleteWalletHasSepayEvents => 'Ví này có dữ liệu ngân hàng từ SePay nên không thể xóa. Hãy lưu trữ ví này ở trang Điểm kiểm tra ví.';

  @override
  String get financeDeleteWalletHasTransfers => 'Ví này có giao dịch chuyển tiền với ví khác nên không thể xóa. Hãy lưu trữ ví này ở trang Điểm kiểm tra ví.';

  @override
  String get financeDeleteWalletInUse => 'Ví này vẫn đang được sử dụng nên không thể xóa. Hãy lưu trữ ví này ở trang Điểm kiểm tra ví.';

  @override
  String get financeDescription => 'Mô tả';

  @override
  String get financeDestinationAmountAuto => 'Tự động';

  @override
  String get financeDestinationAmountAutoHint => 'Tự động điền từ tỷ giá thực tế';

  @override
  String get financeDestinationAmountOptional => 'Số tiền đích';

  @override
  String get financeDestinationAmountOverride => 'Thủ công';

  @override
  String get financeDestinationAmountOverrideHint => 'Dùng số tiền tùy chỉnh — nhấn để chuyển sang tự động';

  @override
  String get financeDestinationWallet => 'Ví đích';

  @override
  String get financeEditCategory => 'Sửa danh mục';

  @override
  String get financeEditTag => 'Sửa thẻ';

  @override
  String get financeEditTransaction => 'Sửa giao dịch';

  @override
  String get financeEditWallet => 'Sửa ví';

  @override
  String get financeExchangeRate => 'Tỷ giá';

  @override
  String get financeExcludedFromReports => 'Đã loại khỏi báo cáo';

  @override
  String get financeExpense => 'Chi tiêu';

  @override
  String get financeFrequentlyUsedCategories => 'Dùng nhiều';

  @override
  String get financeHideAmounts => 'Ẩn số tiền';

  @override
  String get financeIcon => 'Biểu tượng';

  @override
  String get financeIncome => 'Thu nhập';

  @override
  String get financeInvalidAmount => 'Vui lòng nhập số tiền hợp lệ';

  @override
  String get financeInvalidColor => 'Nhập mã màu hex hợp lệ';

  @override
  String get financeInvalidDestinationAmount => 'Vui lòng nhập số tiền đích hợp lệ';

  @override
  String get financeInvertRate => 'Đảo tỷ giá';

  @override
  String get financeManageCategoriesEmptyBody => 'Tạo danh mục cho các mẫu thu nhập và chi tiêu lặp lại.';

  @override
  String get financeManageTagsEmptyBody => 'Tạo thẻ cho nhãn linh hoạt như chuyến đi, đăng ký hoặc dự án.';

  @override
  String get financeNet => 'Ròng';

  @override
  String get financeNetBalance => 'Số dư ròng';

  @override
  String get financeNoCategories => 'Chưa có danh mục';

  @override
  String get financeNoColor => 'Chưa có màu';

  @override
  String get financeNoIconsFound => 'Không tìm thấy biểu tượng';

  @override
  String get financeNoSearchResults => 'Không tìm thấy giao dịch';

  @override
  String get financeNoTag => 'Không gắn thẻ';

  @override
  String get financeNoTags => 'Chưa có thẻ';

  @override
  String get financeNoTransactions => 'Chưa có giao dịch';

  @override
  String get financeNoWallets => 'Chưa có ví';

  @override
  String get financeOverviewActionsSubtitle => 'Đi thẳng vào thao tác bạn cần làm tiếp theo.';

  @override
  String get financeOverviewActivitySubtitle => 'Biến động mới nhất trên tất cả ví của bạn.';

  @override
  String get financeOverviewActivityTitle => 'Hoạt động';

  @override
  String get financeOverviewCreateTransactionHint => 'Ghi nhanh thu, chi hoặc chuyển khoản.';

  @override
  String financeOverviewCrossCurrencyHint(String currency) {
    return 'Bao gồm số dư đã quy đổi giữa các ví. Tiền tệ gốc: $currency.';
  }

  @override
  String get financeOverviewEyebrow => 'Tóm tắt không gian làm việc';

  @override
  String get financeOverviewLabel => 'Tổng quan';

  @override
  String get financeOverviewManageHint => 'Quản lý danh mục, thẻ và cấu trúc tài chính.';

  @override
  String get financeOverviewNoTransactionsBody => 'Các giao dịch sẽ xuất hiện ở đây khi bạn bắt đầu ghi nhận dòng tiền vào ra.';

  @override
  String get financeOverviewNoWalletsBody => 'Tạo ví đầu tiên để bắt đầu theo dõi số dư, chuyển khoản và danh mục.';

  @override
  String financeOverviewRecentCount(int count) {
    return '$count giao dịch gần đây';
  }

  @override
  String financeOverviewSingleCurrencyHint(String currency) {
    return 'Mọi số dư đều đang được theo dõi bằng $currency.';
  }

  @override
  String financeOverviewWalletCount(int count) {
    return '$count ví';
  }

  @override
  String get financeOverviewWalletSectionSubtitle => 'Nhìn nhanh các số dư quan trọng nhất của bạn.';

  @override
  String get financeOverviewWalletSectionTitle => 'Ví';

  @override
  String get financeOverviewWalletsHint => 'Xem số dư và tinh chỉnh từng ví.';

  @override
  String get financePickColor => 'Chọn màu';

  @override
  String get financePickerCategorySubtitle => 'Chọn nhóm phù hợp nhất cho giao dịch này.';

  @override
  String get financePickerLoadingOptions => 'Đang tải ví, danh mục và thẻ...';

  @override
  String get financePickerTagSubtitle => 'Chọn nhãn tùy chọn để thêm ngữ cảnh.';

  @override
  String get financePickerWalletSubtitle => 'Chọn ví mà giao dịch này sẽ tác động.';

  @override
  String get financePreview => 'Xem trước';

  @override
  String get financeQuickActions => 'Thao tác nhanh';

  @override
  String get financeRandomizeColor => 'Ngẫu nhiên';

  @override
  String get financeRecentTransactions => 'Giao dịch gần đây';

  @override
  String get financeReportOptIn => 'Bao gồm trong báo cáo';

  @override
  String get financeSearchCategories => 'Tìm danh mục';

  @override
  String get financeSearchIcons => 'Tìm biểu tượng';

  @override
  String get financeSearchTransactions => 'Tìm kiếm giao dịch';

  @override
  String get financeSearchWallets => 'Tìm ví';

  @override
  String get financeSelectCategory => 'Chọn danh mục';

  @override
  String get financeSelectDestinationWallet => 'Chọn ví đích';

  @override
  String get financeSelectIcon => 'Chọn biểu tượng';

  @override
  String get financeSelectSourceWallet => 'Chọn ví nguồn';

  @override
  String get financeSelectWallet => 'Chọn ví';

  @override
  String get financeSelectWalletAndCategoryFirst => 'Hãy chọn ví và danh mục trước';

  @override
  String get financeSelectWalletAndDestinationFirst => 'Hãy chọn ví nguồn và ví đích trước';

  @override
  String get financeShowAmounts => 'Hiện số tiền';

  @override
  String get financeSourceWallet => 'Ví nguồn';

  @override
  String get financeStatisticsSummary => 'Tổng quan thống kê';

  @override
  String get financeTagDialogSubtitle => 'Đặt tên nhãn và chọn màu để dễ nhận biết.';

  @override
  String get financeTagName => 'Tên thẻ';

  @override
  String get financeTagNameRequired => 'Vui lòng nhập tên thẻ';

  @override
  String get financeTags => 'Thẻ';

  @override
  String get financeTakenAt => 'Thời gian ghi nhận';

  @override
  String get financeTitle => 'Tài chính';

  @override
  String get financeToday => 'Hôm nay';

  @override
  String get financeTotalTransactions => 'Tổng giao dịch';

  @override
  String get financeTransactionCountShort => 'gd';

  @override
  String get financeTransactionCreated => 'Đã tạo giao dịch';

  @override
  String get financeTransactionDeleted => 'Đã xóa giao dịch';

  @override
  String get financeTransactionDetails => 'Chi tiết giao dịch';

  @override
  String get financeTransactionDialogSubtitle => 'Ghi lại số tiền, nguồn và thiết lập hiển thị trong một nơi.';

  @override
  String get financeTransactionUpdated => 'Đã cập nhật giao dịch';

  @override
  String get financeTransactions => 'Giao dịch';

  @override
  String get financeTransfer => 'Chuyển khoản';

  @override
  String get financeTransferMode => 'Chế độ chuyển khoản';

  @override
  String get financeTransferModeEditHint => 'Chỉ có thể đổi chế độ chuyển khoản khi đang sửa một giao dịch chuyển khoản.';

  @override
  String get financeType => 'Loại';

  @override
  String get financeViewAll => 'Xem tất cả';

  @override
  String get financeRecurring => 'Giao dịch định kỳ';

  @override
  String get financeRecurringAddEnd => 'Thêm ngày kết thúc';

  @override
  String get financeRecurringClearEnd => 'Xóa ngày kết thúc';

  @override
  String get financeRecurringDaily => 'Hằng ngày';

  @override
  String get financeRecurringDelete => 'Xóa giao dịch định kỳ';

  @override
  String get financeRecurringEmpty => 'Chưa có giao dịch định kỳ';

  @override
  String financeRecurringEndDate(String date) {
    return 'Kết thúc $date';
  }

  @override
  String get financeRecurringFrequency => 'Tần suất';

  @override
  String get financeRecurringInactive => 'Không hoạt động';

  @override
  String get financeRecurringMonthly => 'Hằng tháng';

  @override
  String get financeRecurringName => 'Tên';

  @override
  String get financeRecurringNew => 'Giao dịch định kỳ mới';

  @override
  String financeRecurringNext(String date) {
    return 'Tiếp theo $date';
  }

  @override
  String get financeRecurringSignedAmount => 'Số tiền (âm cho khoản chi)';

  @override
  String financeRecurringStartDate(String date) {
    return 'Bắt đầu $date';
  }

  @override
  String get financeRecurringWeekly => 'Hằng tuần';

  @override
  String get financeRecurringYearly => 'Hằng năm';

  @override
  String get financeWallet => 'Ví';

  @override
  String get financeWalletBalance => 'Số dư';

  @override
  String get financeWalletBankTab => 'Ngân hàng';

  @override
  String get financeWalletClearImage => 'Xóa hình ảnh';

  @override
  String get financeWalletClearVisual => 'Xóa hình đại diện';

  @override
  String get financeWalletCreditDetails => 'Thông tin tín dụng';

  @override
  String get financeWalletCreditLimit => 'Hạn mức tín dụng';

  @override
  String get financeWalletCreditLimitRequired => 'Hạn mức tín dụng phải lớn hơn 0';

  @override
  String get financeWalletCurrency => 'Tiền tệ';

  @override
  String get financeWalletCurrencyRequired => 'Nhập mã tiền tệ 3 ký tự hợp lệ';

  @override
  String get financeWalletDateRequired => 'Nhập ngày từ 1 đến 31';

  @override
  String get financeWalletDescriptionTooLong => 'Mô tả tối đa 500 ký tự';

  @override
  String get financeWalletDialogSubtitle => 'Thiết lập cách ví này hiển thị và hoạt động trong phần tài chính.';

  @override
  String get financeWalletIconOrImage => 'Biểu tượng hoặc hình ảnh';

  @override
  String financeWalletImageCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count hình khả dụng',
      one: '1 hình khả dụng',
      zero: 'Không có hình ảnh',
    );
    return '$_temp0';
  }

  @override
  String get financeWalletMetadata => 'Thông tin ví';

  @override
  String get financeWalletMobileTab => 'Ví điện tử';

  @override
  String get financeWalletName => 'Tên ví';

  @override
  String get financeWalletNameRequired => 'Vui lòng nhập tên ví';

  @override
  String get financeWalletNoVisual => 'Chưa chọn hình đại diện';

  @override
  String get financeWalletNotFound => 'Không tìm thấy ví';

  @override
  String get financeWalletPaymentDate => 'Ngày thanh toán';

  @override
  String get financeWalletPickImage => 'Chọn hình ảnh';

  @override
  String get financeWalletSearchEmpty => 'Không tìm thấy ví phù hợp';

  @override
  String get financeWalletSearchCurrency => 'Tìm tiền tệ';

  @override
  String get financeWalletSearchImage => 'Tìm hình ảnh';

  @override
  String get financeWalletSelectCurrency => 'Chọn tiền tệ';

  @override
  String get financeWalletStatementDate => 'Ngày sao kê';

  @override
  String financeWalletSummaryHint(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Đã có $count ví sẵn sàng sử dụng',
      one: 'Đã có 1 ví sẵn sàng sử dụng',
      zero: 'Chưa cấu hình ví nào',
    );
    return '$_temp0';
  }

  @override
  String get financeWalletTypeCredit => 'Tín dụng';

  @override
  String get financeWalletTypeStandard => 'Thường';

  @override
  String get financeAll => 'Tất cả';

  @override
  String get financeAllCategories => 'Tất cả danh mục';

  @override
  String get financeAllTime => 'Mọi thời điểm';

  @override
  String get financeAllWallets => 'Tất cả ví';

  @override
  String financeBudgetAlertAt(int percent) {
    return 'Cảnh báo ở mức $percent%';
  }

  @override
  String get financeBudgetAmountRequired => 'Nhập hạn mức lớn hơn không';

  @override
  String get financeBudgetCustom => 'Tùy chỉnh';

  @override
  String financeBudgetDaysLeft(int days) {
    return 'Còn $days ngày';
  }

  @override
  String get financeBudgetDeleted => 'Đã xóa ngân sách';

  @override
  String get financeBudgetEnd => 'Ngày kết thúc';

  @override
  String get financeBudgetEndAfterStart => 'Chọn ngày kết thúc từ ngày bắt đầu trở đi';

  @override
  String get financeBudgetIncomplete => 'Một số khoản chi chưa có tỷ giá nên chưa được tính';

  @override
  String financeBudgetLeft(String amount) {
    return 'Còn $amount';
  }

  @override
  String financeBudgetLimit(String currency) {
    return 'Hạn mức ($currency)';
  }

  @override
  String get financeBudgetMonthly => 'Hằng tháng';

  @override
  String get financeBudgetNamePlaceholder => 'Ví dụ: Thực phẩm';

  @override
  String get financeBudgetDescriptionPlaceholder => 'Các khoản chi trong ngân sách này';

  @override
  String get financeBudgetDeleteFailed => 'Không thể xóa ngân sách';

  @override
  String financeMonthlyBudgetScope(String currency) {
    return 'Ngân sách hằng tháng đang hoạt động bằng $currency';
  }

  @override
  String get financeBudgetName => 'Tên ngân sách';

  @override
  String get financeBudgetNameRequired => 'Nhập tên ngân sách';

  @override
  String financeBudgetOfLimit(String amount) {
    return 'trên $amount';
  }

  @override
  String financeBudgetOver(String amount) {
    return 'Vượt ngân sách $amount';
  }

  @override
  String get financeBudgetSaveFailed => 'Không thể cập nhật ngân sách';

  @override
  String get financeBudgetSaved => 'Đã lưu ngân sách';

  @override
  String get financeBudgetStart => 'Ngày bắt đầu';

  @override
  String get financeBudgetYearly => 'Hằng năm';

  @override
  String get financeBudgets => 'Ngân sách';

  @override
  String get financeDeleteBudget => 'Xóa ngân sách';

  @override
  String get financeDeleteBudgetBody => 'Xóa ngân sách này? Các giao dịch vẫn được giữ lại.';

  @override
  String get financeEditBudget => 'Chỉnh sửa ngân sách';

  @override
  String get financeBalanceHidden => 'Số dư bị ẩn';

  @override
  String get financeHiddenAmount => 'Số tiền đã ẩn';

  @override
  String financeHiddenBalanceCount(int count) {
    return '$count số dư bị ẩn';
  }

  @override
  String get financeIn => 'Thu';

  @override
  String get financeMonthUnavailable => 'Chưa có tổng thu chi trong tháng';

  @override
  String get financeMonth => 'Tháng';

  @override
  String get financeNewBudget => 'Ngân sách mới';

  @override
  String get financeNoAccessBody => 'Bạn không có quyền truy cập thông tin tài chính này.';

  @override
  String get financeNoAccessTitle => 'Cần quyền truy cập tài chính';

  @override
  String get financeNoBudgets => 'Chưa có ngân sách';

  @override
  String get financeNoBudgetsBody => 'Đặt hạn mức chi tiêu để theo dõi tiến độ.';

  @override
  String get financeOfflineBody => 'Kết nối Internet để tải dữ liệu tài chính.';

  @override
  String get financeOfflineTitle => 'Bạn đang ngoại tuyến';

  @override
  String get financeOut => 'Chi';

  @override
  String get financeRecent => 'Hoạt động gần đây';

  @override
  String get financeTotal => 'Tổng';

  @override
  String get financeTransfers => 'Chuyển tiền';

  @override
  String financeWalletCount(int count) {
    return '$count ví';
  }

  @override
  String get financeWallets => 'Ví';

  @override
  String get financeWalletsMustBeDifferent => 'Ví nguồn và ví đích phải khác nhau';

  @override
  String get financeYesterday => 'Hôm qua';

  @override
  String get financeYourWallets => 'Ví của bạn';

  @override
  String get forgotPasswordBackToLogin => 'Quay lại đăng nhập';

  @override
  String get forgotPasswordDescription => 'Hãy dùng ứng dụng web để cập nhật mật khẩu.';

  @override
  String get forgotPasswordInstructions => 'Đăng nhập trên web bằng tài khoản mạng xã hội đã liên kết với email của bạn, sau đó đổi mật khẩu trong phần cài đặt tài khoản.';

  @override
  String get forgotPasswordNote => 'Hiện chưa hỗ trợ đặt lại mật khẩu qua email.';

  @override
  String get forgotPasswordSendReset => 'Gửi liên kết đặt lại';

  @override
  String get forgotPasswordSentMessage => 'Kiểm tra hộp thư đến để tìm liên kết đặt lại mật khẩu.';

  @override
  String get forgotPasswordSentTitle => 'Đã gửi email';

  @override
  String get forgotPasswordTitle => 'Hỗ trợ mật khẩu';

  @override
  String get gallery => 'Thư viện';

  @override
  String get habitsActiveLabel => 'Đang hoạt động';

  @override
  String get habitsActivityEmptyBody => 'Khi ai đó ghi nhận một lượt nhập thói quen, nó sẽ xuất hiện ở đây.';

  @override
  String get habitsActivityEmptyTitle => 'Chưa có nhật ký';

  @override
  String get habitsActivityLabel => 'Hoạt động';

  @override
  String get habitsActivityNoTrackers => 'Hãy tạo bộ theo dõi thói quen trước để bắt đầu thu thập hoạt động.';

  @override
  String get habitsActivitySubtitle => 'Xem các lượt ghi nhận thói quen mới nhất trên mọi bộ theo dõi trong không gian làm việc này.';

  @override
  String get habitsActivityTitle => 'Hoạt động';

  @override
  String get habitsAddExerciseBlock => 'Thêm bài tập';

  @override
  String get habitsAddField => 'Thêm trường';

  @override
  String get habitsAdvancedComposerDescription => 'Dùng ô nhập giá trị đơn giản cho các bộ theo dõi tùy chỉnh.';

  @override
  String get habitsAdvancedComposerTitle => 'Lượt nhập tùy chỉnh';

  @override
  String get habitsAggregationBooleanAny => 'Chỉ cần hoàn thành';

  @override
  String get habitsAggregationCountEntries => 'Đếm lượt nhập';

  @override
  String get habitsAggregationLabel => 'Tổng hợp';

  @override
  String get habitsAggregationMax => 'Lớn nhất';

  @override
  String get habitsAggregationSum => 'Cộng dồn';

  @override
  String get habitsAppearanceLabel => 'Giao diện';

  @override
  String get habitsArchiveTrackerAction => 'Lưu trữ bộ theo dõi';

  @override
  String get habitsArchiveTrackerMessage => 'Bộ theo dõi này sẽ bị xóa khỏi danh sách thói quen đang hoạt động.';

  @override
  String get habitsArchiveTrackerTitle => 'Lưu trữ bộ theo dõi?';

  @override
  String get habitsBestStreak => 'Chuỗi tốt nhất';

  @override
  String get habitsCompleteNow => 'Hoàn thành ngay';

  @override
  String get habitsComposerAdvancedCustom => 'Tùy chỉnh';

  @override
  String get habitsComposerMeasurement => 'Đo lường';

  @override
  String get habitsComposerQuickCheck => 'Đánh dấu nhanh';

  @override
  String get habitsComposerQuickIncrement => 'Cộng nhanh';

  @override
  String get habitsComposerWorkoutSession => 'Buổi tập';

  @override
  String get habitsConsistencyLabel => 'Độ ổn định';

  @override
  String get habitsCreateTrackerAction => 'Tạo bộ theo dõi';

  @override
  String get habitsCreateTrackerDescription => 'Thiết lập mục tiêu, trường nhập liệu và thao tác nhanh cho không gian làm việc.';

  @override
  String get habitsCreateTrackerTitle => 'Tạo bộ theo dõi thói quen';

  @override
  String get habitsCurrentPeriodMetricsTitle => 'Chỉ số chu kỳ hiện tại';

  @override
  String get habitsCurrentStreak => 'Chuỗi hiện tại';

  @override
  String get habitsDeleteEntryAction => 'Xóa lượt nhập';

  @override
  String get habitsDeleteEntryMessage => 'Lượt nhập thói quen này sẽ bị xóa vĩnh viễn.';

  @override
  String get habitsDeleteEntryTitle => 'Xóa lượt nhập?';

  @override
  String get habitsDescriptionLabel => 'Mô tả';

  @override
  String get habitsEditTrackerAction => 'Sửa bộ theo dõi';

  @override
  String get habitsEditTrackerDescription => 'Cập nhật cấu trúc bộ theo dõi, mục tiêu và hành vi thêm nhanh.';

  @override
  String get habitsEditTrackerTitle => 'Sửa bộ theo dõi thói quen';

  @override
  String get habitsEmptyDescription => 'Tạo bộ theo dõi đầu tiên để biến thói quen lặp lại thành điều cả không gian làm việc có thể cùng theo dõi.';

  @override
  String get habitsEmptyTitle => 'Chưa có bộ theo dõi thói quen';

  @override
  String habitsEntriesCountLabel(int count) {
    return '$count lượt nhập';
  }

  @override
  String get habitsEntriesLabel => 'Lượt nhập';

  @override
  String get habitsEntriesTab => 'Lượt nhập';

  @override
  String get habitsEntryDateLabel => 'Ngày nhập';

  @override
  String get habitsEntryNoteLabel => 'Ghi chú';

  @override
  String get habitsEntryTagsHint => 'Các thẻ, ngăn cách bằng dấu phẩy';

  @override
  String get habitsEntryTagsLabel => 'Thẻ';

  @override
  String habitsFieldCardTitle(int count) {
    return 'Trường $count';
  }

  @override
  String get habitsFieldKey => 'Khóa trường';

  @override
  String get habitsFieldKeysUnique => 'Khóa trường phải là duy nhất';

  @override
  String get habitsFieldLabel => 'Nhãn trường';

  @override
  String get habitsFieldOptions => 'Tùy chọn';

  @override
  String get habitsFieldOptionsHint => 'Ví dụ: dễ, trung bình, khó';

  @override
  String get habitsFieldRequired => 'Trường bắt buộc';

  @override
  String get habitsFieldType => 'Loại trường';

  @override
  String get habitsFieldTypeBoolean => 'Đúng/Sai';

  @override
  String get habitsFieldTypeDuration => 'Thời lượng';

  @override
  String get habitsFieldTypeNumber => 'Số';

  @override
  String get habitsFieldTypeSelect => 'Chọn';

  @override
  String get habitsFieldTypeText => 'Văn bản';

  @override
  String get habitsFieldUnit => 'Đơn vị';

  @override
  String get habitsFieldsRequired => 'Hãy thêm ít nhất một trường hợp lệ';

  @override
  String get habitsFieldsTitle => 'Trường dữ liệu';

  @override
  String get habitsFormInvalidNumber => 'Hãy nhập một số hợp lệ';

  @override
  String get habitsFormRequiredField => 'Vui lòng điền các trường bắt buộc';

  @override
  String get habitsFreezeAllowanceLabel => 'Số lần đóng băng';

  @override
  String get habitsIconLabel => 'Biểu tượng';

  @override
  String habitsLatestValueLabel(String value) {
    return 'Gần nhất: $value';
  }

  @override
  String get habitsLeaderboardTab => 'Bảng xếp hạng';

  @override
  String get habitsLibraryComposerChip => 'Trình nhập';

  @override
  String get habitsLibraryCustomizeAction => 'Tùy chỉnh';

  @override
  String get habitsLibraryCustomizeDescription => 'Bắt đầu với bộ theo dõi trống khi thư viện mẫu vẫn chưa đúng ý.';

  @override
  String get habitsLibraryCustomizeTitle => 'Tự tùy chỉnh';

  @override
  String get habitsLibraryDisciplineSubtitle => 'Những cam kết có hoặc không mà bạn muốn thấy mỗi ngày.';

  @override
  String get habitsLibraryDisciplineTitle => 'Kỷ luật';

  @override
  String get habitsLibraryGoalChip => 'Mục tiêu';

  @override
  String get habitsLibraryHealthSubtitle => 'Đo lường và tổng hằng ngày để thấy nền tảng của bạn.';

  @override
  String get habitsLibraryHealthTitle => 'Sức khỏe';

  @override
  String get habitsLibraryLabel => 'Thư viện';

  @override
  String get habitsLibraryRecoverySubtitle => 'Ngủ, sauna, thiền và các nghi thức nạp lại năng lượng.';

  @override
  String get habitsLibraryRecoveryTitle => 'Hồi phục';

  @override
  String get habitsLibraryStrengthSubtitle => 'Buổi tập nặng, bài lift có cấu trúc và bài bodyweight.';

  @override
  String get habitsLibraryStrengthTitle => 'Sức mạnh';

  @override
  String get habitsLibrarySubtitle => 'Bắt đầu với các mẫu mạnh cho tập luyện, hồi phục và kỷ luật hằng ngày.';

  @override
  String get habitsLibraryTitle => 'Thư viện';

  @override
  String get habitsLoadError => 'Không thể tải thói quen lúc này';

  @override
  String get habitsLogEntryAction => 'Ghi nhận';

  @override
  String get habitsLogEntryDescription => 'Lưu cập nhật thói quen mà không cần rời khu vực thói quen.';

  @override
  String get habitsLogEntryTitle => 'Ghi nhận lượt nhập';

  @override
  String get habitsLogMeasurementAction => 'Ghi đo lường';

  @override
  String get habitsLogSessionAction => 'Ghi buổi tập';

  @override
  String get habitsMarkDone => 'Đánh dấu hoàn thành';

  @override
  String get habitsMarkedDone => 'Đã đánh dấu hoàn thành';

  @override
  String get habitsMeasurementDescription => 'Nhập một chỉ số chính và so với lần ghi gần nhất.';

  @override
  String get habitsMeasurementTitle => 'Đo lường';

  @override
  String get habitsMemberPickerLabel => 'Xem thành viên';

  @override
  String get habitsMemberSummariesTitle => 'Tóm tắt thành viên';

  @override
  String get habitsMetricMet => 'Đạt';

  @override
  String get habitsMetricPending => 'Chưa đạt';

  @override
  String get habitsModeDailySummary => 'Tổng hợp theo ngày';

  @override
  String get habitsModeEventLog => 'Nhật ký sự kiện';

  @override
  String get habitsNameLabel => 'Tên';

  @override
  String get habitsNameRequired => 'Tên bộ theo dõi là bắt buộc';

  @override
  String get habitsNoEntries => 'Chưa có lượt nhập';

  @override
  String get habitsNoLeaderboard => 'Chưa có dữ liệu bảng xếp hạng';

  @override
  String get habitsOverviewLabel => 'Hôm nay';

  @override
  String get habitsOverviewTab => 'Tổng quan';

  @override
  String get habitsPeriodDaily => 'Hàng ngày';

  @override
  String get habitsPeriodWeekly => 'Hàng tuần';

  @override
  String get habitsPrimaryMetricLabel => 'Chỉ số chính';

  @override
  String get habitsPrimaryMetricRequired => 'Chọn trường chỉ số chính';

  @override
  String get habitsQuickAddValuesHint => 'Ví dụ: 1, 2, 3';

  @override
  String get habitsQuickAddValuesLabel => 'Giá trị thêm nhanh';

  @override
  String get habitsQuickCheckDescription => 'Dùng một chạm khi thói quen này chỉ cần hoàn thành hoặc chưa hoàn thành.';

  @override
  String get habitsQuickCheckTitle => 'Đánh dấu nhanh';

  @override
  String get habitsQuickIncrementDescription => 'Điều chỉnh tổng hiện tại bằng các chip nhanh hoặc nhập số tùy chỉnh.';

  @override
  String get habitsQuickIncrementTitle => 'Tăng nhanh';

  @override
  String get habitsQuickLogValueRequired => 'Hãy nhập giá trị trước khi lưu';

  @override
  String get habitsRecoveryWindowDescription => 'Dùng sửa chuỗi hoặc đóng băng khi một chu kỳ chuỗi cần được giữ nguyên.';

  @override
  String get habitsRecoveryWindowLabel => 'Cửa sổ phục hồi';

  @override
  String get habitsRecoveryWindowTitle => 'Cửa sổ phục hồi';

  @override
  String get habitsRepairStreakAction => 'Sửa chuỗi';

  @override
  String get habitsSaveEntry => 'Lưu lượt nhập';

  @override
  String get habitsSaveTrackerAction => 'Lưu bộ theo dõi';

  @override
  String get habitsScopeMember => 'Thành viên';

  @override
  String get habitsScopeSelf => 'Cá nhân';

  @override
  String get habitsScopeTeam => 'Nhóm';

  @override
  String get habitsSearchHint => 'Tìm thói quen, nghi thức hoặc chỉ số';

  @override
  String get habitsSelectOptionsRequired => 'Trường chọn phải có ít nhất một tùy chọn';

  @override
  String get habitsStartDateLabel => 'Ngày bắt đầu';

  @override
  String habitsStreakChip(int count) {
    return '$count chuỗi';
  }

  @override
  String get habitsSummarySubtitle => 'Theo dõi các nghi thức, thói quen và động lực chung trong không gian làm việc.';

  @override
  String get habitsSummaryTargetsMet => 'Đạt mục tiêu';

  @override
  String get habitsSummaryTopStreak => 'Chuỗi cao nhất';

  @override
  String get habitsSummaryTrackers => 'Bộ theo dõi';

  @override
  String get habitsSummaryVolume => 'Khối lượng hiện tại';

  @override
  String habitsTargetChip(double count) {
    return 'Mục tiêu $count';
  }

  @override
  String get habitsTargetOperatorEq => 'Chính xác';

  @override
  String get habitsTargetOperatorGte => 'Ít nhất';

  @override
  String get habitsTargetOperatorLabel => 'Điều kiện mục tiêu';

  @override
  String get habitsTargetPeriodLabel => 'Chu kỳ mục tiêu';

  @override
  String get habitsTargetValueLabel => 'Giá trị mục tiêu';

  @override
  String get habitsTargetValueRequired => 'Giá trị mục tiêu phải lớn hơn 0';

  @override
  String get habitsTeamMembers => 'Thành viên nhóm';

  @override
  String get habitsTeamSummaryTitle => 'Tóm tắt nhóm';

  @override
  String get habitsTemplateLabel => 'Bắt đầu từ mẫu';

  @override
  String get guestAgenda => 'Chương trình họp';

  @override
  String get guestArticles => 'Bản nháp bài viết';

  @override
  String get guestConnect => 'Kết nối tài khoản';

  @override
  String get guestConnectDetails => 'Cho phép kết nối mạng ngay và trong những lần mở ứng dụng sau? Tài khoản đã lưu có thể hoạt động trở lại và đồng bộ các thay đổi đang chờ. Dữ liệu cục bộ vẫn ở trên thiết bị này.';

  @override
  String get guestContact => 'Điện thoại hoặc email';

  @override
  String get guestConversation => 'Cuộc trò chuyện';

  @override
  String get guestDelete => 'Xóa vĩnh viễn mục này khỏi thiết bị?';

  @override
  String get guestDetails => 'Chi tiết';

  @override
  String get guestDeviceOnly => 'Bất kỳ ai dùng thiết bị này đều có thể mở dữ liệu. Sau khi đăng nhập, vào Quyền riêng tư → Đồng bộ dữ liệu trên thiết bị để sao chép các mục đã chọn.';

  @override
  String get guestDiscard => 'Bỏ các thay đổi chưa lưu?';

  @override
  String get guestDiscardAction => 'Bỏ thay đổi';

  @override
  String get guestDownloads => 'Hãy hoàn tất hoặc hủy tải mô hình rồi thử lại.';

  @override
  String get guestDrafts => 'Tin nhắn nháp';

  @override
  String get guestFilename => 'Tên tệp';

  @override
  String get guestHabitDays => 'Số ngày đã hoàn thành';

  @override
  String get guestInvalidQuantity => 'Nhập một số nguyên không âm.';

  @override
  String get guestLessons => 'Bài học';

  @override
  String get guestMail => 'Thư nháp';

  @override
  String get guestMeetings => 'Ghi chú cuộc họp';

  @override
  String get guestName => 'Tên';

  @override
  String get guestNew => 'Tạo mới';

  @override
  String get guestOffline => 'Chế độ ngoại tuyến';

  @override
  String get guestParticipants => 'Người tham gia';

  @override
  String get guestQuantity => 'Số lượng tồn kho';

  @override
  String get guestRestart => 'Hãy đóng hẳn rồi mở lại Tuturuuu để bắt đầu chế độ ngoại tuyến. Phiên hiện tại vẫn trực tuyến.';

  @override
  String get guestRestartDetails => 'Chế độ ngoại tuyến bắt đầu sau khi bạn đóng hẳn rồi mở lại Tuturuuu. Phiên hiện tại vẫn trực tuyến cho đến lúc đó. Dữ liệu tài khoản tách biệt với dữ liệu cục bộ trên thiết bị này.';

  @override
  String get guestResume => 'Kết nối và đồng bộ';

  @override
  String get guestSchedule => 'Dùng ngoại tuyến lần tới';

  @override
  String get guestStart => 'Dùng không cần tài khoản';

  @override
  String get guestStorageError => 'Không thể mở hoặc lưu dữ liệu cục bộ. Hãy kiểm tra bộ nhớ thiết bị và thử lại.';

  @override
  String get guestSyncAccount => 'Tài khoản';

  @override
  String get guestSyncCalendar => 'Tạo sự kiện kéo dài một giờ.';

  @override
  String get guestSyncChanged => 'Đã sửa trên thiết bị · tạo bản sao riêng';

  @override
  String get guestSyncCms => 'Tạo bản nháp chưa xuất bản với nội dung trong phần tóm tắt.';

  @override
  String get guestSyncCmsSlug => 'Rút gọn đường dẫn bài viết còn tối đa 120 ký tự hoặc để trống.';

  @override
  String get guestSyncCmsSummary => 'Phần tóm tắt CMS có tối đa 1.000 ký tự. Hãy lưu toàn văn vào Ghi chú hoặc rút gọn bản nháp.';

  @override
  String get guestSyncCmsTitle => 'Đặt tiêu đề bài viết từ 1 đến 160 ký tự.';

  @override
  String get guestSyncConfirm => 'Sao chép vào không gian làm việc này?';

  @override
  String get guestSyncContactEmail => 'Sửa địa chỉ email hoặc nhập số điện thoại trong chế độ ngoại tuyến.';

  @override
  String get guestSyncContactName => 'Rút gọn tên liên hệ còn tối đa 10.000 ký tự.';

  @override
  String get guestSyncContactNote => 'Ghi chú của liên hệ có tối đa 1.000 ký tự. Hãy lưu nội dung dài hơn vào Ghi chú.';

  @override
  String get guestSyncContactPhone => 'Rút gọn số điện thoại còn tối đa 10.000 ký tự.';

  @override
  String get guestSyncCopied => 'Đã sao chép';

  @override
  String get guestSyncCopy => 'Sao chép mục đã chọn';

  @override
  String get guestSyncDestination => 'Chọn nơi lưu';

  @override
  String get guestSyncDoneTasks => 'Công việc đã hoàn thành';

  @override
  String get guestSyncDrive => 'Lưu tệp văn bản với tên riêng biệt.';

  @override
  String get guestSyncDriveFolder => 'Chọn đường dẫn thư mục hợp lệ dài tối đa 1.024 ký tự hoặc để trống.';

  @override
  String get guestSyncDriveName => 'Rút gọn tên tệp còn tối đa 214 ký tự để có chỗ cho hậu tố riêng.';

  @override
  String get guestSyncDuplicate => 'Các mục đã sửa sẽ tạo bản sao mới. Những bản sao hiện có không thay đổi.';

  @override
  String get guestSyncEmpty => 'Không có dữ liệu trên thiết bị để sao chép vào đây.';

  @override
  String get guestSyncExpired => 'Tài khoản hoặc không gian làm việc đã thay đổi. Hãy mở lại mục đồng bộ.';

  @override
  String get guestSyncFailed => 'Không tải được nơi lưu. Hãy thử lại.';

  @override
  String get guestSyncFound => 'Đã tìm thấy bản sao';

  @override
  String get guestSyncHabitLimit => 'Mô tả thói quen có tối đa 400 ký tự, kể cả ngày hoàn thành. Hãy lưu toàn bộ lịch sử vào Ghi chú.';

  @override
  String get guestSyncHabits => 'Tạo thói quen hằng ngày. Các ngày đã hoàn thành được ghi trong phần mô tả.';

  @override
  String get guestSyncHint => 'Chọn dữ liệu để sao chép. Bản gốc vẫn ở trên thiết bị này.';

  @override
  String get guestSyncLimit => 'Chọn tối đa 25 mục mỗi lần.';

  @override
  String get guestSyncMissing => 'Tôi đã kiểm tra. Không có bản sao.';

  @override
  String get guestSyncNone => 'Không có nơi lưu phù hợp. Hãy kiểm tra quyền truy cập rồi thử lại.';

  @override
  String get guestSyncNotes => 'Chỉ sao chép dưới dạng ghi chú';

  @override
  String get guestSyncOpenTasks => 'Công việc chưa xong';

  @override
  String get guestSyncRejected => 'Chưa tạo bản sao. Hãy kiểm tra dữ liệu và nơi lưu, rồi chọn lại để thử.';

  @override
  String get guestSyncResolve => 'Kiểm tra bản sao';

  @override
  String get guestSyncRetry => 'Chưa xác nhận · chọn để thử lại';

  @override
  String get guestSyncReview => 'Xem lại lựa chọn';

  @override
  String get guestSyncRunning => 'Hãy dừng bộ đếm giờ ở chế độ ngoại tuyến trước.';

  @override
  String get guestSyncShared => 'Người có quyền truy cập không gian làm việc này có thể thấy các bản sao.';

  @override
  String get guestSyncTimerLimit => 'Mỗi phiên phải kéo dài ít nhất một phút. Hãy giữ phiên ngắn hơn trên thiết bị hoặc lưu vào Ghi chú.';

  @override
  String get guestSyncTitle => 'Đồng bộ dữ liệu trên thiết bị';

  @override
  String get guestSyncUnknown => 'Hãy kiểm tra không gian làm việc trước khi thử lại. Bản sao có thể đã tồn tại.';

  @override
  String get guestSyncWorkspace => 'Đổi không gian làm việc';

  @override
  String get guestSyncWorkspaceLabel => 'Không gian làm việc';

  @override
  String get guestTextFiles => 'Tệp văn bản trên thiết bị';

  @override
  String get guestTitle => 'Tiêu đề';

  @override
  String get habitsTitle => 'Thói quen';

  @override
  String get habitsOfflineUnavailable => 'Không khả dụng ngoại tuyến';

  @override
  String get habitsTodayLabel => 'Hôm nay';

  @override
  String get habitsTodayTotalHint => 'Tổng hôm nay';

  @override
  String get habitsTopStreakLabel => 'Chuỗi cao nhất';

  @override
  String get habitsTrackerNoDescription => 'Chưa có mô tả';

  @override
  String get habitsTrackingModeLabel => 'Chế độ theo dõi';

  @override
  String get habitsUseFreezeAction => 'Dùng đóng băng';

  @override
  String get habitsWorkoutBlockTitle => 'Khối bài tập';

  @override
  String get habitsWorkoutBlocksRequired => 'Hãy thêm ít nhất một khối bài tập';

  @override
  String get habitsWorkoutExerciseName => 'Bài tập';

  @override
  String get habitsWorkoutReps => 'Rep';

  @override
  String get habitsWorkoutSessionDescription => 'Thêm một hoặc nhiều khối bài tập với số hiệp, số rep và mức tạ tùy chọn.';

  @override
  String get habitsWorkoutSessionTitle => 'Buổi tập';

  @override
  String get habitsWorkoutSets => 'Hiệp';

  @override
  String get habitsWorkoutTotalReps => 'Tổng rep';

  @override
  String get habitsWorkoutTotalSets => 'Tổng hiệp';

  @override
  String get habitsWorkoutTotalVolume => 'Tổng khối lượng';

  @override
  String get habitsWorkoutWeight => 'Mức tạ';

  @override
  String get homeCalendarEmpty => 'Không có sự kiện trong tuần này.';

  @override
  String get homeCustomize => 'Tùy chỉnh Trang chủ';

  @override
  String get homeGreetingAfternoon => 'Chào buổi chiều';

  @override
  String homeGreetingAfternoonNamed(String name) {
    return 'Chào buổi chiều, $name';
  }

  @override
  String get homeGreetingEvening => 'Chào buổi tối';

  @override
  String homeGreetingEveningNamed(String name) {
    return 'Chào buổi tối, $name';
  }

  @override
  String get homeGreetingMorning => 'Chào buổi sáng';

  @override
  String homeGreetingMorningNamed(String name) {
    return 'Chào buổi sáng, $name';
  }

  @override
  String get homeHiddenWidgets => 'Tiện ích đã ẩn';

  @override
  String get homeHideWidget => 'Ẩn tiện ích';

  @override
  String get homeSectionCalendar => 'Lịch';

  @override
  String get homeNotAvailableOffline => 'Không khả dụng khi ngoại tuyến';

  @override
  String get homeSectionLoadFailed => 'Dữ liệu của bạn vẫn an toàn. Hãy thử lại sau giây lát.';

  @override
  String homeSectionLoadFailedTitle(String section) {
    return 'Không tải được $section';
  }

  @override
  String get homeSectionToday => 'Hôm nay';

  @override
  String get homeSectionUpNext => 'Sắp tới';

  @override
  String get homeSeeAll => 'Xem tất cả';

  @override
  String get homeShowWidget => 'Hiện tiện ích';

  @override
  String get homeTodayEmpty => 'Không có việc đến hạn hôm nay.';

  @override
  String get homeUpNextEmpty => 'Chưa có việc sắp tới.';

  @override
  String get homeWidgetTasks => 'Hôm nay và Sắp tới';

  @override
  String get homeWorkspaceChipsLabel => 'Không gian làm việc';

  @override
  String get homeWorkspaceEditPins => 'Sửa không gian làm việc đã ghim';

  @override
  String get homeWorkspaceFind => 'Tìm không gian làm việc';

  @override
  String get homeWorkspaceMore => 'Thêm';

  @override
  String get homeWorkspaceMoreLabel => 'Thêm không gian làm việc';

  @override
  String get homeWorkspaceNew => 'Không gian làm việc mới';

  @override
  String get homeWorkspacePin => 'Ghim vào Trang chủ';

  @override
  String get homeWorkspacePinsDescription => 'Không gian làm việc đã ghim hiển thị dạng thẻ trên Trang chủ.';

  @override
  String get homeWorkspacePinsFailed => 'Không thể lưu không gian làm việc đã ghim.';

  @override
  String get homeWorkspacePinsTitle => 'Không gian làm việc đã ghim';

  @override
  String get homeWorkspaceUnpin => 'Bỏ ghim khỏi Trang chủ';

  @override
  String get inventoryAddCategory => 'Thêm danh mục';

  @override
  String get inventoryAddManufacturer => 'Thêm nhà sản xuất';

  @override
  String get inventoryAddOwner => 'Thêm chủ sở hữu';

  @override
  String get inventoryAddUnit => 'Thêm đơn vị';

  @override
  String get inventoryAddWarehouse => 'Thêm kho';

  @override
  String get inventoryAdjustStock => 'Điều chỉnh tồn kho';

  @override
  String get inventoryAuditActorLabel => 'Người thực hiện';

  @override
  String get inventoryAuditAfter => 'Sau';

  @override
  String get inventoryAuditBefore => 'Trước';

  @override
  String get inventoryAuditChangedFields => 'Trường đã thay đổi';

  @override
  String inventoryAuditChanges(int count) {
    return '$count thay đổi';
  }

  @override
  String get inventoryAuditEmpty => 'Nhật ký sẽ xuất hiện ở đây sau khi sản phẩm, tồn kho hoặc giao dịch bán được cập nhật.';

  @override
  String get inventoryAuditEventArchived => 'Lưu trữ';

  @override
  String get inventoryAuditEventCreated => 'Tạo mới';

  @override
  String get inventoryAuditEventDeleted => 'Xóa';

  @override
  String get inventoryAuditEventReactivated => 'Kích hoạt lại';

  @override
  String get inventoryAuditEventSaleCreated => 'Tạo giao dịch bán';

  @override
  String get inventoryAuditEventUpdated => 'Cập nhật';

  @override
  String get inventoryAuditLabel => 'Nhật ký';

  @override
  String get inventoryAuditNoChanges => 'Không có thay đổi trường';

  @override
  String get inventoryAuditOccurredAt => 'Thời điểm';

  @override
  String get inventoryAuditRecentSubtitle => 'Theo dõi thay đổi về sản phẩm, tồn kho, cấu hình và giao dịch bán trong không gian làm việc.';

  @override
  String get inventoryAuditRecentTitle => 'Hoạt động gần đây';

  @override
  String get inventoryAuditSubject => 'Đối tượng';

  @override
  String get inventoryAuditSubtitle => 'Biết ai đã thay đổi sản phẩm, tồn kho, cấu hình và giao dịch bán.';

  @override
  String get inventoryCheckoutAllCategories => 'Tất cả danh mục';

  @override
  String get inventoryCheckoutAutoCategory => 'Danh mục tự liên kết';

  @override
  String get inventoryCheckoutAvailableProductsSubtitle => 'Điều chỉnh số lượng trực tiếp từ tồn kho khả dụng tại quầy.';

  @override
  String get inventoryCheckoutAvailableProductsTitle => 'Sản phẩm khả dụng';

  @override
  String get inventoryCheckoutBrowseTab => 'Chọn hàng';

  @override
  String get inventoryCheckoutCartEmpty => 'Thêm sản phẩm từ tab chọn hàng để xem lại và tạo giao dịch bán.';

  @override
  String get inventoryCheckoutCartReconciled => 'Đã cập nhật giỏ hàng. Kiểm tra tổng tiền trước khi tạo đơn.';

  @override
  String inventoryCheckoutCartRemoved(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Đã loại bỏ $count sản phẩm không còn khả dụng. Kiểm tra giỏ hàng trước khi tạo đơn.',
    );
    return '$_temp0';
  }

  @override
  String get inventoryCheckoutCartTab => 'Giỏ hàng';

  @override
  String get inventoryCheckoutCartTotal => 'Tổng giỏ hàng';

  @override
  String get inventoryCheckoutCategoryOverride => 'Ghi đè danh mục';

  @override
  String get inventoryCheckoutCategoryRequired => 'Chọn danh mục thu nhập trước khi tạo giao dịch bán.';

  @override
  String get inventoryCheckoutCheckoutDetailsSubtitle => 'Chọn nơi ghi nhận giao dịch trước khi tạo hóa đơn.';

  @override
  String get inventoryCheckoutCheckoutDetailsTitle => 'Thông tin thanh toán';

  @override
  String get inventoryCheckoutEmpty => 'Chưa có tồn kho khả dụng để bán.';

  @override
  String get inventoryCheckoutManualCategoryRequired => 'Hãy chọn danh mục thu nhập khi giỏ hàng trộn nhiều danh mục liên kết hoặc chưa có danh mục liên kết.';

  @override
  String get inventoryCheckoutNoSearchResults => 'Không có sản phẩm nào khớp với tìm kiếm hiện tại.';

  @override
  String get inventoryCheckoutNoWalletSelected => 'Chưa chọn ví';

  @override
  String get inventoryCheckoutOptionsUnavailable => 'Không thể làm mới một số lựa chọn thanh toán. Các giai đoạn hiện có vẫn dùng được; hãy thử lại để khôi phục ví, danh mục, sản phẩm hoặc giai đoạn còn thiếu.';

  @override
  String get inventoryCheckoutPeriodRulesChanged => 'Một số sản phẩm không phù hợp với kỳ bán hàng này. Đối soát giỏ hàng để tiếp tục.';

  @override
  String get inventoryCheckoutProductsRequired => 'Thêm ít nhất một sản phẩm trước khi tạo giao dịch bán.';

  @override
  String get inventoryCheckoutReconcileCart => 'Đối soát giỏ hàng';

  @override
  String get inventoryCheckoutReconcileCartHelp => 'Làm mới giá và loại bỏ sản phẩm không còn phù hợp với kỳ bán hàng này.';

  @override
  String get inventoryCheckoutScopeChanged => 'Tài khoản hoặc không gian làm việc đã thay đổi. Đóng màn hình này và mở lại đơn bán trong không gian làm việc của đơn.';

  @override
  String get inventoryCheckoutSelectedItems => 'Dòng đã chọn';

  @override
  String get inventoryCheckoutSubmit => 'Tạo giao dịch bán';

  @override
  String get inventoryCheckoutSubtitle => 'Tạo nhanh một giao dịch bán tại quầy và ghi nhận qua hóa đơn.';

  @override
  String get inventoryCheckoutTitle => 'Bán hàng';

  @override
  String get inventoryCheckoutTotalItems => 'Tổng món';

  @override
  String get inventoryCheckoutValidationError => 'Hãy chọn ví, xử lý danh mục và thêm ít nhất một sản phẩm.';

  @override
  String get inventoryCheckoutWallet => 'Ví';

  @override
  String get inventoryCheckoutWalletRequired => 'Chọn ví trước khi tạo giao dịch bán.';

  @override
  String get inventoryCreateProduct => 'Tạo sản phẩm';

  @override
  String get inventoryEditProduct => 'Sửa sản phẩm';

  @override
  String get inventoryLoadedLowStock => 'Tồn kho thấp trong sản phẩm đã tải';

  @override
  String get inventoryManageCategories => 'Danh mục sản phẩm';

  @override
  String get inventoryManageCategoriesSubtitle => 'Nhóm sản phẩm theo quầy, kệ, menu hoặc bộ sưu tập.';

  @override
  String get inventoryManageEmpty => 'Chưa có cấu hình nào.';

  @override
  String get inventoryManageLabel => 'Quản lý';

  @override
  String get inventoryManageManufacturers => 'Nhà sản xuất';

  @override
  String get inventoryManageManufacturersSubtitle => 'Chuẩn hóa nhà sản xuất để lọc và báo cáo sản phẩm.';

  @override
  String get inventoryManageNameRequired => 'Hãy nhập tên.';

  @override
  String get inventoryManageOwners => 'Chủ sở hữu';

  @override
  String get inventoryManageOwnersSubtitle => 'Giữ phần gán chủ sở hữu tách biệt với nhân viên đang thao tác tại quầy.';

  @override
  String get inventoryManageSubtitle => 'Thiết lập chủ sở hữu và dữ liệu tra cứu mà quầy hàng cần dùng.';

  @override
  String get inventoryManageUnits => 'Đơn vị';

  @override
  String get inventoryManageUnitsSubtitle => 'Xác định cách đếm, bán và hiển thị tồn kho.';

  @override
  String get inventoryManageWarehouses => 'Kho';

  @override
  String get inventoryManageWarehousesSubtitle => 'Tách các vị trí tồn kho để cảnh báo sắp hết hàng chính xác hơn.';

  @override
  String get inventoryNoBreakdownData => 'Chưa có dữ liệu phân tích.';

  @override
  String get inventoryNoLinkedFinanceCategory => 'Chưa liên kết danh mục tài chính';

  @override
  String get inventoryNoLinkedManufacturer => 'Không có nhà sản xuất';

  @override
  String get inventoryNoLowStockProducts => 'Hiện chưa có sản phẩm sắp hết hàng.';

  @override
  String get inventoryOverviewCategories => 'Theo danh mục';

  @override
  String get inventoryOverviewCategoriesSubtitle => 'Xem nhóm sản phẩm nào đang mang về doanh thu.';

  @override
  String get inventoryOverviewExpense => 'Chi tiêu';

  @override
  String get inventoryOverviewIncome => 'Thu nhập';

  @override
  String get inventoryOverviewLabel => 'Tổng quan';

  @override
  String get inventoryOverviewLowStock => 'Sắp hết hàng';

  @override
  String get inventoryOverviewLowStockSubtitle => 'Những sản phẩm cần được chú ý trước đợt bán tiếp theo.';

  @override
  String get inventoryOverviewOwners => 'Theo chủ sở hữu';

  @override
  String get inventoryOverviewOwnersSubtitle => 'Phân tách doanh thu theo chủ sở hữu của từng sản phẩm.';

  @override
  String get inventoryOverviewRecentSales => 'Bán hàng gần đây';

  @override
  String get inventoryOverviewRecentSalesSubtitle => 'Các giao dịch bán gần nhất được ghi nhận từ hóa đơn tồn kho.';

  @override
  String get inventoryOverviewSalesRevenue => 'Doanh thu tồn kho';

  @override
  String get inventoryOverviewSubtitle => 'Theo dõi doanh thu, áp lực tồn kho và hiệu suất theo chủ sở hữu.';

  @override
  String get inventoryOwnerArchived => 'Đã lưu trữ';

  @override
  String get inventoryProductAddInventoryRow => 'Thêm dòng tồn kho';

  @override
  String get inventoryProductAmount => 'Số lượng';

  @override
  String get inventoryProductAmountRequired => 'Nhập số lượng.';

  @override
  String inventoryProductAvailableSummary(String amount, String price) {
    return 'Còn $amount • $price';
  }

  @override
  String get inventoryProductCategory => 'Danh mục sản phẩm';

  @override
  String get inventoryProductCategoryRequired => 'Chọn danh mục sản phẩm.';

  @override
  String get inventoryProductDeleteConfirm => 'Xóa sản phẩm này? Nếu giao dịch đã có tham chiếu đến sản phẩm, máy chủ sẽ lưu trữ sản phẩm khi đồng bộ.';

  @override
  String get inventoryProductDescription => 'Mô tả';

  @override
  String get inventoryProductDetailsSubtitle => 'Đặt tên sản phẩm, gán chủ sở hữu và liên kết mặc định tài chính.';

  @override
  String get inventoryProductDetailsTitle => 'Thông tin sản phẩm';

  @override
  String get inventoryProductEditorSubtitle => 'Tạo sản phẩm sẵn sàng bán tại quầy với giá cố định và các dòng tồn kho.';

  @override
  String get inventoryProductFinanceCategory => 'Danh mục tài chính liên kết';

  @override
  String get inventoryProductInventory => 'Các dòng tồn kho';

  @override
  String get inventoryProductInventoryRows => 'Dòng';

  @override
  String get inventoryProductInventorySubtitle => 'Mỗi dòng đại diện cho đơn vị, kho, số lượng, ngưỡng và giá bán.';

  @override
  String get inventoryProductManufacturer => 'Nhà sản xuất';

  @override
  String get inventoryProductMinAmount => 'Mức tối thiểu';

  @override
  String get inventoryProductMinAmountRequired => 'Nhập mức tối thiểu.';

  @override
  String get inventoryProductName => 'Tên sản phẩm';

  @override
  String get inventoryProductNameRequired => 'Nhập tên sản phẩm.';

  @override
  String get inventoryProductNumberInvalid => 'Nhập số hợp lệ.';

  @override
  String get inventoryProductOptionsUnavailable => 'Không thể tải một số tùy chọn sản phẩm. Bạn vẫn có thể chỉnh sửa và thử lại để khôi phục các lựa chọn còn thiếu.';

  @override
  String get inventoryProductOwner => 'Chủ sở hữu';

  @override
  String get inventoryProductOwnerRequired => 'Chọn chủ sở hữu.';

  @override
  String get inventoryProductPrice => 'Giá';

  @override
  String get inventoryProductPriceRequired => 'Nhập giá.';

  @override
  String get inventoryProductSaved => 'Đã lưu sản phẩm.';

  @override
  String get inventoryProductUnit => 'Đơn vị';

  @override
  String get inventoryProductUnitRequired => 'Chọn đơn vị.';

  @override
  String get inventoryProductUntitled => 'Sản phẩm chưa đặt tên';

  @override
  String get inventoryProductUsage => 'Công dụng';

  @override
  String get inventoryProductValidationError => 'Hãy điền đủ sản phẩm, chủ sở hữu, danh mục và thông tin tồn kho bắt buộc.';

  @override
  String get inventoryProductWarehouse => 'Kho';

  @override
  String get inventoryProductWarehouseRequired => 'Chọn kho.';

  @override
  String get inventoryProductsEmpty => 'Tạo sản phẩm để bắt đầu theo dõi tồn kho và bán hàng tại quầy.';

  @override
  String get inventoryProductsLabel => 'Sản phẩm';

  @override
  String get inventoryProductsListSubtitle => 'Chạm vào sản phẩm để sửa thông tin, giá hoặc các dòng tồn kho.';

  @override
  String get inventoryProductsListTitle => 'Danh mục sản phẩm';

  @override
  String get inventoryProductsSubtitle => 'Tìm kiếm, xem nhanh và chỉnh sửa các sản phẩm đã chuẩn bị cho quầy.';

  @override
  String get inventoryRealtimeDisabled => 'Realtime đang tắt cho không gian làm việc này.';

  @override
  String get inventoryRealtimeEnabled => 'Đã bật realtime';

  @override
  String get inventoryRedesignAllEvents => 'Tất cả sự kiện';

  @override
  String inventoryRedesignDays(int count) {
    return '$count ngày';
  }

  @override
  String get inventoryRedesignLimitedData => 'Dữ liệu hạn chế. Đang hiển thị bản lưu gần nhất.';

  @override
  String get inventoryRedesignLoadedRevenue => 'Doanh thu từ hóa đơn đã tải';

  @override
  String get inventoryRedesignLoadedSearch => 'Tìm trong bản ghi có sẵn';

  @override
  String inventoryRedesignPendingCount(int count) {
    return '$count thay đổi chưa đồng bộ';
  }

  @override
  String get inventoryRedesignPendingDeletion => 'Đang chờ xác nhận xóa';

  @override
  String get inventoryRedesignReceiptActivity => 'Hoạt động hóa đơn';

  @override
  String get inventoryRedesignReceiptCoverage => 'Số lượng từ các hóa đơn gần đây có sẵn, không phải tổng đầy đủ của kỳ. Ngày thiếu dữ liệu chưa xác định. Không suy ra tổng tiền hay số lượng sản phẩm.';

  @override
  String inventoryRedesignRecentSample(int count) {
    return '$count bản ghi có sẵn · phạm vi hạn chế';
  }

  @override
  String get inventoryRedesignSelectedLines => 'Dòng đã chọn';

  @override
  String inventoryRedesignUnknownCurrencies(int count) {
    return 'Đã loại $count hóa đơn chưa xác định tiền tệ';
  }

  @override
  String inventoryRedesignUnknownDates(int count) {
    return '$count bản ghi chưa có ngày';
  }

  @override
  String get inventorySaleCreated => 'Đã tạo giao dịch bán từ tồn kho.';

  @override
  String get inventorySaleDeleted => 'Đã xóa giao dịch bán.';

  @override
  String get inventorySaleUpdated => 'Đã cập nhật giao dịch bán.';

  @override
  String inventorySalesCreatorBadge(String name) {
    return 'Tạo bởi $name';
  }

  @override
  String get inventorySalesDelete => 'Xóa giao dịch bán';

  @override
  String get inventorySalesDeleteConfirm => 'Xóa giao dịch bán này và hoàn lại tồn kho?';

  @override
  String get inventorySalesEdit => 'Sửa giao dịch bán';

  @override
  String get inventorySalesEmpty => 'Các giao dịch bán tạo từ hóa đơn sẽ xuất hiện ở đây.';

  @override
  String get inventorySalesFallbackTitle => 'Giao dịch bán tồn kho';

  @override
  String inventorySalesItemsCount(int count) {
    return '$count mặt hàng';
  }

  @override
  String get inventorySalesLabel => 'Bán hàng';

  @override
  String get inventorySalesLineItems => 'Dòng hàng';

  @override
  String get inventorySalesNote => 'Ghi chú';

  @override
  String get inventorySalesPeriodArchive => 'Lưu trữ giai đoạn';

  @override
  String get inventorySalesPeriodArchived => 'Đã lưu trữ giai đoạn bán hàng.';

  @override
  String get inventorySalesPeriodAssignmentHelp => 'Dùng mùa hoặc sự kiện để nhóm giao dịch này trong báo cáo.';

  @override
  String get inventorySalesPeriodAssignmentLabel => 'Giai đoạn bán hàng';

  @override
  String get inventorySalesPeriodCreate => 'Giai đoạn mới';

  @override
  String get inventorySalesPeriodCreateDescription => 'Nhóm doanh số theo mùa, sự kiện, chiến dịch hoặc khoảng vận hành.';

  @override
  String get inventorySalesPeriodCreateTitle => 'Tạo giai đoạn bán hàng';

  @override
  String get inventorySalesPeriodDateInvalid => 'Ngày kết thúc phải bằng hoặc sau ngày bắt đầu.';

  @override
  String get inventorySalesPeriodEdit => 'Chỉnh sửa';

  @override
  String get inventorySalesPeriodEditDescription => 'Cập nhật tên, ngày và ghi chú nội bộ của giai đoạn.';

  @override
  String get inventorySalesPeriodEditTitle => 'Chỉnh sửa giai đoạn bán hàng';

  @override
  String get inventorySalesPeriodEndsAt => 'Ngày kết thúc';

  @override
  String get inventorySalesPeriodName => 'Tên';

  @override
  String get inventorySalesPeriodNamePlaceholder => 'Hè 2026 hoặc TuCon 2026';

  @override
  String get inventorySalesPeriodNameRequired => 'Nhập tên giai đoạn.';

  @override
  String get inventorySalesPeriodNoDate => 'Không có ngày';

  @override
  String get inventorySalesPeriodNotes => 'Ghi chú';

  @override
  String get inventorySalesPeriodNotesPlaceholder => 'Thông tin tùy chọn cho đội ngũ';

  @override
  String get inventorySalesPeriodOpen => 'Mở giai đoạn bán hàng';

  @override
  String get inventorySalesPeriodProductRules => 'Điều kiện sản phẩm';

  @override
  String get inventorySalesPeriodProductRulesDescription => 'Chọn doanh số sản phẩm nào có thể được đưa vào giai đoạn này.';

  @override
  String get inventorySalesPeriodProductsRequired => 'Chọn ít nhất một sản phẩm cho quy tắc này.';

  @override
  String inventorySalesPeriodProductsSelected(int count) {
    return 'Đã chọn $count';
  }

  @override
  String get inventorySalesPeriodRestore => 'Khôi phục giai đoạn';

  @override
  String get inventorySalesPeriodRestored => 'Đã khôi phục giai đoạn bán hàng.';

  @override
  String get inventorySalesPeriodSave => 'Lưu thay đổi';

  @override
  String get inventorySalesPeriodScopeAll => 'Tất cả sản phẩm';

  @override
  String get inventorySalesPeriodScopeAllowlist => 'Chỉ sản phẩm đã chọn';

  @override
  String get inventorySalesPeriodScopeBlocklist => 'Tất cả trừ sản phẩm đã chọn';

  @override
  String get inventorySalesPeriodSearchProducts => 'Tìm sản phẩm';

  @override
  String get inventorySalesPeriodStartsAt => 'Ngày bắt đầu';

  @override
  String get inventorySalesPeriodUnassigned => 'Chưa có giai đoạn';

  @override
  String get inventorySalesPeriodUpdated => 'Đã cập nhật giai đoạn bán hàng.';

  @override
  String get inventorySalesPeriodsAll => 'Tất cả giai đoạn';

  @override
  String get inventorySalesPeriodsDescription => 'Theo dõi theo mùa, sự kiện và khoảng chiến dịch.';

  @override
  String get inventorySalesPeriodsTitle => 'Giai đoạn bán hàng';

  @override
  String get inventorySalesRecentSubtitle => 'Xem lại các giao dịch bán tồn kho gần nhất đã ghi qua hóa đơn.';

  @override
  String get inventorySalesRecentTitle => 'Lịch sử bán hàng';

  @override
  String get inventorySalesSave => 'Lưu giao dịch bán';

  @override
  String get inventorySalesSubtitle => 'Theo dõi các giao dịch bán đã hoàn tất và nơi tiền được ghi nhận.';

  @override
  String get inventorySalesTitle => 'Tiêu đề';

  @override
  String get inventorySaveProduct => 'Lưu sản phẩm';

  @override
  String get inventorySearchProducts => 'Tìm sản phẩm';

  @override
  String get inventoryItemArchived => 'Đã lưu trữ';

  @override
  String get inventoryItemsLoadFailed => 'Không tải được sản phẩm';

  @override
  String get inventoryItemsLoadMoreFailed => 'Không tải thêm được sản phẩm';

  @override
  String inventoryItemAvailable(String amount) {
    return 'Còn $amount';
  }

  @override
  String inventoryItemMoreLocations(int count) {
    return 'Thêm $count vị trí';
  }

  @override
  String get inventoryItemNoStock => 'Chưa thiết lập tồn kho';

  @override
  String get inventoryItemStockHidden => 'Tồn kho bị ẩn';

  @override
  String get inventoryItemsEmptyTitle => 'Chưa có sản phẩm';

  @override
  String get inventoryItemsNoMatch => 'Không có sản phẩm phù hợp';

  @override
  String get inventoryItemsNoMatchMessage => 'Tìm kiếm theo tên sản phẩm. Hãy thử tên khác hoặc xoá tìm kiếm.';

  @override
  String get inventoryItemsNoneArchived => 'Không có sản phẩm đã lưu trữ';

  @override
  String get inventoryScanAction => 'Quét mã';

  @override
  String get inventoryScanHint => 'Hướng camera vào mã QR hoặc mã vạch của sản phẩm.';

  @override
  String inventoryScanMatches(String code) {
    return 'Tên khớp với “$code”';
  }

  @override
  String get inventoryScanNotFound => 'Không có sản phẩm nào trong không gian làm việc này khớp với mã này.';

  @override
  String get inventoryScanNotProduct => 'Không thể dùng mã này để tìm sản phẩm.';

  @override
  String get inventoryScanSearchInstead => 'Chuyển sang tìm kiếm';

  @override
  String get inventoryScanTitle => 'Quét mã';

  @override
  String get inventoryScanUnavailable => 'Không dùng được camera';

  @override
  String get inventorySeasonHistoricalReadOnly => 'Lịch sử bán theo mùa chỉ có thể xem tại đây. Giá đã ghi nhận được giữ nguyên.';

  @override
  String inventorySeasonPriceAsOf(String currency, String asOf, String timeZone) {
    return 'Giá mùa · $currency · tại $asOf (UTC) · ngày mùa theo $timeZone';
  }

  @override
  String get inventorySeasonPriceCached => 'Bản nháp ngoại tuyến sử dụng giá mùa đã lưu. Giá và tình trạng hàng sẽ được kiểm tra khi đồng bộ.';

  @override
  String get inventorySeasonPriceLoading => 'Đang kiểm tra giá mùa hiện tại…';

  @override
  String get inventorySeasonPriceUnavailable => 'Giá mùa không khả dụng hoặc đã hết hạn. Kết nối, làm mới và kiểm tra giỏ hàng trước khi bán.';

  @override
  String get inventorySeasonRecoveryCheck => 'Kiểm tra kết quả bán hàng';

  @override
  String get inventorySeasonRecoveryTitle => 'Khôi phục đơn bán hàng';

  @override
  String get inventorySeasonRecoveryUnavailable => 'Không thể truy cập bộ lưu trữ khôi phục. Tạm khóa tạo đơn cho đến khi có thể khôi phục an toàn.';

  @override
  String get inventorySeasonRetryPending => 'Chưa xác định được kết quả bán hàng. Kiểm tra yêu cầu đã lưu trước khi gửi lại đúng nội dung. Bạn có thể rời màn hình và khôi phục trong tài khoản, không gian làm việc này; không tạo đơn thay thế.';

  @override
  String get inventorySetupSyncFirst => 'Đồng bộ mục mới này trước khi sử dụng, chỉnh sửa hoặc xóa.';

  @override
  String get inventoryStockHealthActive => 'Sản phẩm đang hoạt động';

  @override
  String inventoryStockHealthAsOf(String timestamp) {
    return 'Ảnh chụp từ máy chủ: $timestamp UTC';
  }

  @override
  String get inventoryStockHealthDenied => 'Bạn không có quyền xem phân tích tồn kho.';

  @override
  String get inventoryStockHealthIncomplete => 'Ảnh chụp chưa đầy đủ: một vài số đếm hoặc thời gian máy chủ bị thiếu.';

  @override
  String get inventoryStockHealthLoading => 'Đang tải tình trạng tồn kho…';

  @override
  String get inventoryStockHealthLow => 'Dòng tồn kho thấp';

  @override
  String get inventoryStockHealthOut => 'Dòng hết hàng';

  @override
  String get inventoryStockHealthOverlap => 'Số dòng thấp/hết hàng có thể trùng nhau. Kiểm tra thấp/hết hàng theo số lượng không tính dòng không giới hạn; các dòng này được đếm riêng. Biểu đồ so sánh số dòng.';

  @override
  String get inventoryStockHealthScope => 'Sản phẩm đang hoạt động · mọi dòng tồn kho, gồm kho đã lưu trữ';

  @override
  String get inventoryStockHealthTitle => 'Tình trạng tồn kho';

  @override
  String get inventoryStockHealthUnavailable => 'Không thể tải tình trạng tồn kho. Kéo để làm mới và thử lại.';

  @override
  String get inventoryStockHealthUnconfigured => 'Sản phẩm chưa có dòng tồn kho';

  @override
  String get inventoryStockHealthUnknown => 'Chưa có dữ liệu';

  @override
  String get inventoryStockHealthUnlimited => 'Dòng tồn kho không giới hạn';

  @override
  String get inventoryStockNoRows => 'Chưa cấu hình dòng tồn kho.';

  @override
  String get inventoryStockUnlimited => 'Không giới hạn';

  @override
  String get inventoryStockUnlimitedHint => 'Để trống số lượng để không giới hạn tồn kho.';

  @override
  String get inventoryTitle => 'Tồn kho';

  @override
  String get loginContinueWithEmail => 'Tiếp tục với email';

  @override
  String get loginForgotPassword => 'Quên mật khẩu?';

  @override
  String get loginOtpInstruction => 'Nhập mã 6 chữ số chúng tôi đã gửi đến email của bạn.';

  @override
  String loginOtpRateLimitedInstruction(Object seconds) {
    return 'Nhập mã bên dưới hoặc dùng mật khẩu thay thế. Thử lại sau $seconds giây.';
  }

  @override
  String get loginResendOtp => 'Gửi lại mã';

  @override
  String loginRetryAfter(Object seconds) {
    return 'Thử lại sau $seconds giây';
  }

  @override
  String loginRetryIn(Object seconds) {
    return 'Thử lại sau $seconds giây';
  }

  @override
  String get loginSendOtp => 'Gửi mã';

  @override
  String get loginSignIn => 'Đăng nhập';

  @override
  String get loginSignUpPrompt => 'Chưa có tài khoản? Đăng ký';

  @override
  String get loginSubtitle => 'Đăng nhập để tiếp tục';

  @override
  String get loginTitle => 'Chào mừng trở lại';

  @override
  String get loginUseOtpInstead => 'Dùng mã email thay thế';

  @override
  String get loginUsePasswordInstead => 'Dùng mật khẩu thay thế';

  @override
  String get loginVerifyOtp => 'Xác minh mã';

  @override
  String get mailAccessRequired => 'Bạn cần tài khoản @tuturuuu.com để dùng Thư.';

  @override
  String get mailActionFailed => 'Không thể hoàn tất thao tác. Thư nháp vẫn được giữ lại, vui lòng thử lại.';

  @override
  String get mailAdmin => 'Quản trị viên';

  @override
  String get mailAfterArchive => 'Sau khi lưu trữ hoặc xóa';

  @override
  String get mailAfterArchiveList => 'Quay lại danh sách';

  @override
  String get mailAfterArchiveNext => 'Mở cuộc trò chuyện tiếp theo';

  @override
  String get mailAiDraft => 'Soạn thư với AI';

  @override
  String get mailAiInstructions => 'Bạn muốn viết nội dung gì?';

  @override
  String get mailAllLabels => 'Tất cả nhãn và thư mục';

  @override
  String get mailAnyone => 'Mọi người';

  @override
  String get mailAppearanceAppTheme => 'Giao diện ứng dụng';

  @override
  String get mailAppearanceOriginal => 'Nguyên bản';

  @override
  String get mailArchive => 'Lưu trữ';

  @override
  String get mailAttach => 'Đính kèm tệp';

  @override
  String get mailAutoApply => 'Tự động áp dụng';

  @override
  String get mailAutoDraft => 'Tự động soạn thư trả lời';

  @override
  String get mailBcc => 'Bcc';

  @override
  String get mailBlockInvalid => 'Nhập địa chỉ email hoặc tên miền hợp lệ có thể chặn.';

  @override
  String get mailBlockMoveExisting => 'Chuyển thư hiện có từ người gửi này vào Thư rác';

  @override
  String get mailBlockSender => 'Chặn người gửi';

  @override
  String get mailBlockSenderPlaceholder => 'Địa chỉ email hoặc @tên-miền';

  @override
  String get mailBlockedSenders => 'Người gửi bị chặn';

  @override
  String get mailBody => 'Nội dung';

  @override
  String get mailCalendarLinkChanged => 'Lời mời hoặc sự kiện đã thay đổi. Vui lòng xem trước lại.';

  @override
  String get mailCalendarLinkConfirm => 'Xác nhận liên kết';

  @override
  String get mailCalendarLinkFailed => 'Không thể cập nhật liên kết. Vui lòng thử lại.';

  @override
  String get mailCalendarLinkInvalid => 'Dán liên kết Lịch của sự kiện đã chọn.';

  @override
  String get mailCalendarLinkLinked => 'Đã liên kết sự kiện Lịch';

  @override
  String get mailCalendarLinkNotice => 'Liên kết giữ cả hai bản ghi. Phản hồi vẫn gửi đến người tổ chức ban đầu.';

  @override
  String get mailCalendarLinkOpen => 'Mở sự kiện đã liên kết';

  @override
  String get mailCalendarLinkOriginal => 'Lời mời gốc';

  @override
  String get mailCalendarLinkPreview => 'Xem trước liên kết';

  @override
  String get mailCalendarLinkSelected => 'Sự kiện Lịch đã chọn';

  @override
  String get mailCalendarLinkTitle => 'Liên kết với Lịch';

  @override
  String get mailCalendarLinkUnavailable => 'Sự kiện này không khả dụng trong tài khoản của bạn.';

  @override
  String get mailCalendarLinkUnlink => 'Gỡ liên kết';

  @override
  String get mailCalendarLinkUrl => 'Liên kết sự kiện Lịch';

  @override
  String get mailCatchAll => 'Hộp thư nhận mọi địa chỉ';

  @override
  String get mailCc => 'Cc';

  @override
  String get mailCompose => 'Soạn thư';

  @override
  String get mailDefaultAction => 'Thao tác email mặc định';

  @override
  String get mailDeleteConfirm => 'Xóa mục này? Bạn không thể hoàn tác thao tác này.';

  @override
  String get mailDeleteDraft => 'Xóa bản nháp';

  @override
  String get mailDeleteDraftConfirmation => 'Xóa vĩnh viễn bản nháp này và các tệp đính kèm?';

  @override
  String get mailDeliveryProvider => 'Dịch vụ gửi thư';

  @override
  String get mailDescription => 'Mô tả';

  @override
  String get mailDiscardSettingsAction => 'Bỏ thay đổi';

  @override
  String get mailDiscardSettingsDescription => 'Các thay đổi cài đặt Mail của bạn chưa được lưu.';

  @override
  String get mailDiscardSettingsTitle => 'Bỏ thay đổi?';

  @override
  String get mailDomainDefault => 'Mặc định của tên miền';

  @override
  String get mailDownload => 'Tải xuống hoặc chia sẻ tệp';

  @override
  String get mailDrafts => 'Thư nháp';

  @override
  String get mailEmail => 'Địa chỉ email';

  @override
  String get mailEmpty => 'Không có thư';

  @override
  String get mailEmptyFolderDescription => 'Thư trong thư mục này sẽ xuất hiện tại đây.';

  @override
  String get mailFolders => 'Thư mục';

  @override
  String get mailForward => 'Chuyển tiếp';

  @override
  String get mailForwardTo => 'Chuyển tiếp đến địa chỉ hộp thư';

  @override
  String get mailForwarding => 'Chuyển tiếp tự động';

  @override
  String get mailForwardingOff => 'Tắt';

  @override
  String get mailGenerate => 'Tạo nội dung';

  @override
  String get mailGroupAttachments => 'Ai được gửi tệp đính kèm';

  @override
  String get mailGroupPosting => 'Ai được gửi thư đến nhóm';

  @override
  String get mailGroupSendAs => 'Ai được gửi thư thay mặt nhóm';

  @override
  String get mailInbox => 'Hộp thư đến';

  @override
  String get mailInvalidRecipient => 'Vui lòng nhập địa chỉ email người nhận hợp lệ.';

  @override
  String get mailInvitationAccept => 'Chấp nhận';

  @override
  String get mailInvitationDecline => 'Từ chối';

  @override
  String get mailInvitationFailed => 'Chưa xác nhận được phản hồi. Thử lại cùng phản hồi để kiểm tra trạng thái.';

  @override
  String mailInvitationIdentity(String attendee, String organizer) {
    return 'Trả lời với tư cách $attendee cho người tổ chức $organizer';
  }

  @override
  String get mailInvitationJoin => 'Tham gia cuộc họp';

  @override
  String get mailInvitationLocation => 'Địa điểm';

  @override
  String get mailInvitationPending => 'Phản hồi đang chờ xử lý. Kiểm tra lại trước khi trả lời.';

  @override
  String get mailInvitationRetry => 'Tải lại thông tin lời mời';

  @override
  String get mailInvitationSending => 'Đang gửi phản hồi…';

  @override
  String mailInvitationSent(String response) {
    return 'Đã gửi phản hồi: $response';
  }

  @override
  String get mailInvitationTentative => 'Có thể tham gia';

  @override
  String get mailInvitationTitle => 'Lời mời lịch';

  @override
  String get mailInvitationWhen => 'Thời gian';

  @override
  String get mailKeyboardBack => 'Đóng cuộc trò chuyện hoặc bỏ chọn';

  @override
  String get mailKeyboardNavigate => 'Cuộc trò chuyện tiếp theo hoặc trước đó';

  @override
  String get mailKeyboardReference => 'Xem phím tắt';

  @override
  String get mailKeyboardSelect => 'Chọn cuộc trò chuyện';

  @override
  String get mailKeyboardShortcuts => 'Phím tắt';

  @override
  String get mailLabels => 'Nhãn';

  @override
  String get mailLoadFailed => 'Không thể tải thư';

  @override
  String get mailLoadFailedDescription => 'Không thể truy xuất thư. Kiểm tra kết nối và thử lại.';

  @override
  String get mailLoadImages => 'Hiển thị ảnh từ bên ngoài';

  @override
  String get mailHideImages => 'Ẩn ảnh từ bên ngoài';

  @override
  String get mailLoadImagesDescription => 'Mặc định hiển thị ảnh. Người gửi có thể biết khi bạn mở thư.';

  @override
  String get mailLoadMore => 'Xem thêm';

  @override
  String get mailMailbox => 'Hộp thư';

  @override
  String get mailManagers => 'Người quản lý';

  @override
  String get mailMarkAllRead => 'Đánh dấu tất cả đã đọc';

  @override
  String get mailMarkUnread => 'Đánh dấu chưa đọc';

  @override
  String get mailMembers => 'Thành viên';

  @override
  String get mailMessageAppearance => 'Giao diện thư';

  @override
  String get mailMessageDetails => 'Thông tin thư';

  @override
  String get mailMute => 'Tắt thông báo chuỗi thư';

  @override
  String get mailMuted => 'Đã tắt thông báo';

  @override
  String get mailMove => 'Chuyển';

  @override
  String get mailName => 'Tên';

  @override
  String get mailNoBlockedSenders => 'Chưa chặn người gửi nào';

  @override
  String get mailNoMailboxes => 'Không có hộp thư khả dụng';

  @override
  String get mailNoSubject => '(Không có tiêu đề)';

  @override
  String get mailOpenFailed => 'Không thể mở thư này. Vui lòng thử lại.';

  @override
  String get mailOrganization => 'Thành viên tổ chức';

  @override
  String get mailOwner => 'Chủ sở hữu';

  @override
  String get mailPreviewEmptyMessage => 'Chọn một cuộc hội thoại trong danh sách để đọc tại đây.';

  @override
  String get mailPreviewEmptyTitle => 'Chọn một cuộc hội thoại';

  @override
  String get mailReadTimeoutDescription => 'Mail phản hồi quá chậm. Hãy đợi vài giây rồi thử lại.';

  @override
  String get mailRefreshFailed => 'Không thể làm mới. Đang hiển thị thư đã lưu.';

  @override
  String get mailRemoveAttachment => 'Xóa tệp đính kèm';

  @override
  String get mailReply => 'Trả lời';

  @override
  String get mailReplyAll => 'Trả lời tất cả';

  @override
  String get mailRestore => 'Chuyển về hộp thư đến';

  @override
  String get mailSaveDraft => 'Lưu thư nháp';

  @override
  String get mailSearch => 'Tìm thư';

  @override
  String get mailAddLabel => 'Thêm nhãn';

  @override
  String get mailRemoveLabel => 'Gỡ nhãn';

  @override
  String get mailSelectUnread => 'Chọn thư chưa đọc';

  @override
  String get mailSelectStarred => 'Chọn thư có gắn sao';

  @override
  String get mailSelectUnstarred => 'Chọn thư không gắn sao';

  @override
  String get mailSelectRead => 'Chọn thư đã đọc';

  @override
  String mailSelectionCount(int count) {
    return 'Đã chọn $count';
  }

  @override
  String get mailSelectAll => 'Chọn tất cả thư đã tải';

  @override
  String get mailSend => 'Gửi';

  @override
  String get mailSender => 'Người gửi';

  @override
  String get mailSenderName => 'Tên người gửi';

  @override
  String get mailSent => 'Đã gửi';

  @override
  String get mailSettings => 'Cài đặt thư';

  @override
  String get mailSignature => 'Chữ ký';

  @override
  String get mailSignatureHtml => 'Chữ ký HTML';

  @override
  String get mailSignatureHtmlPlaceholder => 'Dán mã HTML của chữ ký';

  @override
  String get mailSmartLabels => 'Nhãn thông minh';

  @override
  String get mailSnooze => 'Tạm ẩn';

  @override
  String get mailSnoozeCustom => 'Chọn ngày và giờ';

  @override
  String get mailSnoozeDay => 'Sau 24 giờ';

  @override
  String get mailSnoozeFuture => 'Vui lòng chọn thời gian trong tương lai.';

  @override
  String get mailSnoozeHour => 'Sau một giờ';

  @override
  String get mailSnoozeWeek => 'Sau một tuần';

  @override
  String get mailSnoozed => 'Đã tạm ẩn';

  @override
  String get mailSpam => 'Thư rác';

  @override
  String get mailStar => 'Gắn sao';

  @override
  String get mailStarred => 'Đã gắn sao';

  @override
  String get mailSubject => 'Tiêu đề';

  @override
  String get mailSwipeActions => 'Thao tác vuốt';

  @override
  String get mailSwipeLeft => 'Vuốt sang trái';

  @override
  String get mailSwipeMove => 'Chuyển vào thư mục';

  @override
  String get mailSwipeNone => 'Không có';

  @override
  String get mailSwipeRead => 'Đã đọc / chưa đọc';

  @override
  String get mailSwipeRight => 'Vuốt sang phải';

  @override
  String get mailSwipeStar => 'Gắn sao / bỏ sao';

  @override
  String get mailSwipeUndo => 'Hoàn tác';

  @override
  String get mailTitle => 'Thư';

  @override
  String get mailTo => 'Đến';

  @override
  String get mailTrash => 'Thùng rác';

  @override
  String get mailUnblockRestore => 'Bỏ chặn và chuyển thư liên quan về Hộp thư đến';

  @override
  String get mailUnblockSender => 'Bỏ chặn người gửi';

  @override
  String get mailUnmute => 'Bật lại thông báo';

  @override
  String mailUnreadCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count chưa đọc',
    );
    return '$_temp0';
  }

  @override
  String get mailUnsnooze => 'Đưa về hộp thư đến ngay';

  @override
  String get mailUnstar => 'Bỏ gắn sao';

  @override
  String get mailViewOriginal => 'Xem thư có định dạng';

  @override
  String get mailViewer => 'Người xem';

  @override
  String get meetAccessDenied => 'Bạn không thể tham gia cuộc họp này';

  @override
  String get meetAdmit => 'Cho phép';

  @override
  String get meetApprovedParticipant => 'Người tham gia đã được phê duyệt';

  @override
  String get meetAskMira => 'Hỏi riêng Mira';

  @override
  String get meetCallEnded => 'Cuộc họp đã kết thúc';

  @override
  String get meetCamera => 'Máy ảnh';

  @override
  String get meetCameraOff => 'Tắt camera';

  @override
  String get meetCameraOn => 'Bật camera';

  @override
  String get meetChat => 'Trò chuyện';

  @override
  String get meetCollaboration => 'Cộng tác';

  @override
  String get meetCollaborationUnavailable => 'Cộng tác hiện không khả dụng. Hãy vào lại cuộc họp rồi thử lại.';

  @override
  String get meetConnecting => 'Đang kết nối cuộc họp…';

  @override
  String get meetCostsUnavailable => 'Chưa có ước tính chi phí.';

  @override
  String get meetCreated => 'Đã tạo cuộc họp.';

  @override
  String get meetDecline => 'Từ chối';

  @override
  String get meetDelete => 'Xóa cuộc họp';

  @override
  String get meetDeleteConfirm => 'Xóa cuộc họp này? Thao tác này không thể hoàn tác.';

  @override
  String get meetDeleted => 'Đã xóa cuộc họp.';

  @override
  String get meetDeviceAlreadyJoined => 'Bạn đã ở trong cuộc họp này';

  @override
  String get meetDeviceChoiceHint => 'Chọn cách tham gia từ thiết bị này.';

  @override
  String get meetDeviceEchoHint => 'Tắt micrô trên một thiết bị để tránh tiếng vọng.';

  @override
  String get meetDurableRequests => 'Yêu cầu phòng họp';

  @override
  String get meetDuration => 'Thời lượng';

  @override
  String get meetEditMeeting => 'Chỉnh sửa cuộc họp';

  @override
  String get meetEmptyDescription => 'Chưa có cuộc họp nào. Lên lịch một cuộc họp để giữ cả nhóm đồng bộ.';

  @override
  String get meetEndForEveryone => 'Kết thúc cho mọi người';

  @override
  String get meetEstimatedCosts => 'Chi phí ước tính';

  @override
  String get meetEveryone => 'Mọi người';

  @override
  String get meetFixtureConnected => 'Đã kết nối cuộc họp cục bộ';

  @override
  String get meetFixtureReconnect => 'Kết nối lại cuộc họp';

  @override
  String get meetFixtureRevoke => 'Chủ phòng: dừng chia sẻ màn hình';

  @override
  String get meetForgetApproval => 'Quên phê duyệt';

  @override
  String get meetFutureStartRequired => 'Chọn thời gian bắt đầu trong tương lai.';

  @override
  String get meetInstantMeeting => 'Bắt đầu cuộc họp ngay';

  @override
  String get meetInstantMeetingHint => 'Tạo cuộc họp chưa đặt tên và tham gia ngay';

  @override
  String get meetInvitePeople => 'Mời mọi người';

  @override
  String get meetInvitePeopleHint => 'Chia sẻ liên kết đến cuộc họp này';

  @override
  String get meetJoin => 'Tham gia cuộc gọi';

  @override
  String get meetJoinAnotherDevice => 'Tham gia trên thiết bị khác';

  @override
  String get meetLeave => 'Rời cuộc gọi';

  @override
  String get meetLeaveOrEnd => 'Rời hoặc kết thúc cuộc họp?';

  @override
  String get meetLiveCost => 'Mira';

  @override
  String get meetLockRoom => 'Khóa phòng họp';

  @override
  String get meetLowerHand => 'Hạ tay';

  @override
  String get meetMediaCaptureFailed => 'Không thể bật micro hoặc camera. Hãy kiểm tra quyền của ứng dụng.';

  @override
  String get meetMediaConnectFailed => 'Kết nối âm thanh và video đã quá thời gian chờ. Hãy thử lại.';

  @override
  String get meetMediaPublishFailed => 'Không thể kết nối micro hoặc camera của bạn với cuộc gọi.';

  @override
  String get meetMediaReceiveFailed => 'Không thể kết nối âm thanh hoặc video của người tham gia khác.';

  @override
  String get meetMediaSendFailed => 'Micro hoặc camera đã kết nối nhưng chưa gửi âm thanh hoặc hình ảnh. Hãy kiểm tra thiết bị rồi thử lại.';

  @override
  String get meetMediaSessionFailed => 'Không thể bắt đầu phiên âm thanh và video của cuộc gọi.';

  @override
  String get meetMediaUnavailable => 'Âm thanh hoặc video của cuộc gọi chưa kết nối được.';

  @override
  String get meetMeetingName => 'Tên cuộc họp';

  @override
  String get meetMessageHint => 'Nhắn cho mọi người';

  @override
  String get meetMicrophone => 'Micrô';

  @override
  String meetMinutes(int count) {
    return '$count phút';
  }

  @override
  String get meetMiraActionFailed => 'Không thể cập nhật mục duyệt của Mira. Vui lòng thử lại.';

  @override
  String get meetMiraApprovalHint => 'Mira sẽ thực hiện các hành động được liệt kê. Hãy kiểm tra từng nội dung trước khi duyệt.';

  @override
  String get meetMiraApprovalTitle => 'Duyệt hành động trong không gian làm việc?';

  @override
  String get meetMiraApprove => 'Duyệt hành động';

  @override
  String get meetMiraAudioMute => 'Tắt âm thanh Mira';

  @override
  String get meetMiraAudioRetry => 'Thử lại âm thanh Mira';

  @override
  String get meetMiraAudioUnmute => 'Bật âm thanh Mira';

  @override
  String get meetMiraConsentBlocked => 'Hãy cho phép chia sẻ với Google Gemini để hỏi Mira.';

  @override
  String get meetMiraCost => 'Mira';

  @override
  String get meetMiraDeny => 'Từ chối hành động';

  @override
  String get meetMiraDiscard => 'Bỏ bản nháp';

  @override
  String get meetMiraReplyFailed => 'Mira không thể trả lời tin nhắn trong phòng.';

  @override
  String get meetMiraRetry => 'Thử lại với Mira';

  @override
  String get meetMiraReviewFailed => 'Không thể tải các mục duyệt riêng tư của Mira.';

  @override
  String get meetMiraReviewRefresh => 'Tải lại mục duyệt';

  @override
  String get meetMiraReviews => 'Duyệt hành động riêng tư';

  @override
  String get meetMiraReviewsHint => 'Chỉ bạn thấy các bản nháp và yêu cầu này. Hãy kiểm tra hành động trong không gian làm việc trước khi duyệt.';

  @override
  String get meetMiraThinking => 'Mira đang chuẩn bị câu trả lời…';

  @override
  String get meetMute => 'Tắt micrô';

  @override
  String get meetMuteParticipant => 'Tắt micrô người tham gia';

  @override
  String get meetNewMeeting => 'Cuộc họp mới';

  @override
  String get meetNoParticipants => 'Đang chờ người khác tham gia';

  @override
  String meetNoticeChat(String name) {
    return '$name đã gửi tin nhắn';
  }

  @override
  String meetNoticeJoined(String name) {
    return '$name đã tham gia cuộc họp';
  }

  @override
  String get meetNoticeView => 'Xem';

  @override
  String meetNoticeWaiting(String name) {
    return '$name đang yêu cầu tham gia';
  }

  @override
  String get meetNotificationSound => 'Âm thanh thông báo';

  @override
  String get meetOpenLink => 'Mở liên kết';

  @override
  String get meetPartialEstimate => 'Ước tính chưa đầy đủ. Một số chi phí nhà cung cấp chưa được tính.';

  @override
  String get meetParticipantActions => 'Thao tác với người tham gia';

  @override
  String get meetParticipantRecording => 'Cho phép người tham gia ghi hình';

  @override
  String get meetParticipantRecordingHint => 'Người tham gia có thể bắt đầu ghi khi thiết bị của họ hỗ trợ.';

  @override
  String get meetParticipants => 'Người tham gia';

  @override
  String get meetParticipantsAndInvite => 'Người tham gia và lời mời';

  @override
  String get meetPreviewPrivate => 'Chỉ bạn thấy hình ảnh xem trước từ camera cho đến khi tham gia.';

  @override
  String get meetPrivateEmpty => 'Hỏi riêng Mira về cuộc họp này.';

  @override
  String get meetPrivateHint => 'Chỉ bạn thấy cuộc trò chuyện này. Hãy xem lại câu trả lời trước khi chia sẻ với mọi người.';

  @override
  String get meetPrivateMira => 'Trò chuyện riêng với Mira';

  @override
  String get meetPrivateRequestFailed => 'Mira chưa thể trả lời. Hãy thử gửi lại tin nhắn.';

  @override
  String get meetRaiseHand => 'Giơ tay';

  @override
  String get meetReactionCelebrate => 'Chúc mừng';

  @override
  String get meetReactionClap => 'Vỗ tay';

  @override
  String get meetReactionHeart => 'Yêu thích';

  @override
  String get meetReactionLaugh => 'Cười';

  @override
  String get meetReactionLike => 'Thích';

  @override
  String get meetReactionWow => 'Ngạc nhiên';

  @override
  String get meetReactions => 'Cảm xúc';

  @override
  String get meetReadyToJoin => 'Sẵn sàng tham gia?';

  @override
  String get meetReconnecting => 'Đang kết nối lại…';

  @override
  String get meetRecordingAccess => 'Chia sẻ bản ghi với người tham gia';

  @override
  String get meetRecordingAccessHint => 'Người tham gia có thể xem các bản ghi cuộc họp đã lưu.';

  @override
  String meetRecordingSessions(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count bản ghi',
      one: '1 bản ghi',
    );
    return '$_temp0';
  }

  @override
  String get meetRecordings => 'Bản ghi';

  @override
  String get meetRemoveParticipant => 'Xóa người tham gia';

  @override
  String get meetReviewCheckFailed => 'Không thể kiểm tra trạng thái cuộc họp. Vui lòng thử lại trước khi bật micrô hoặc camera.';

  @override
  String get meetReviewHint => 'Xem lại bản ghi lời nói và ghi chú của cuộc họp này.';

  @override
  String get meetReviewMicrophone => 'Micrô';

  @override
  String get meetReviewNoNotes => 'Chưa có ghi chú.';

  @override
  String get meetReviewNoTranscript => 'Chưa có bản ghi lời nói.';

  @override
  String get meetReviewNotes => 'Ghi chú cuộc họp';

  @override
  String get meetReviewNotesCost => 'Tạo ghi chú';

  @override
  String get meetReviewPrivate => 'Người chủ trì chưa chia sẻ ghi chú cuộc họp.';

  @override
  String get meetReviewSharedAudio => 'Âm thanh chia sẻ';

  @override
  String get meetReviewTotalCost => 'Tổng cộng';

  @override
  String get meetReviewTranscript => 'Bản ghi lời nói';

  @override
  String get meetReviewTranscriptionCost => 'Chuyển giọng nói thành văn bản';

  @override
  String get meetReviewUnavailable => 'Thông tin cuộc họp tạm thời không khả dụng.';

  @override
  String get meetReviewUnknownSpeaker => 'Người nói chưa xác định';

  @override
  String get meetReviewUnpriced => 'Một số yêu cầu chưa được tính trong ước tính này.';

  @override
  String get meetRoomMiraNoticeBody => 'Khi có người hỏi Mira, Google Gemini có thể đọc tin nhắn trò chuyện của phòng này để trả lời.';

  @override
  String meetRoomMiraNoticeBy(String name) {
    return 'Mira đang bật, do $name bật';
  }

  @override
  String get meetRoomMiraNoticeDetails => 'Chi tiết';

  @override
  String get meetRoomMiraNoticeDetailsBody => 'Mira trả lời khi có người hỏi trong phần trò chuyện của phòng bằng @mira. Để trả lời, Mira gửi các tin nhắn gần đây của phòng, có thể gồm tin nhắn của người tham gia khác, đến Google Gemini. Không gian làm việc của cuộc họp quyết định cách dùng Mira, Tuturuuu vận hành Mira cho không gian đó, và Google Gemini có thể xử lý dữ liệu ngoài Việt Nam. Chỉ người đặt câu hỏi cần cho phép chia sẻ với Google Gemini. Vui lòng không chia sẻ thông tin cá nhân nhạy cảm trong phần trò chuyện của phòng.';

  @override
  String get meetRoomMiraNoticeDetailsTitle => 'Mira trong cuộc họp này';

  @override
  String get meetRoomMiraNoticeOn => 'Mira đang bật trong cuộc họp này';

  @override
  String get meetSaveChat => 'Lưu trò chuyện của phòng';

  @override
  String get meetScheduleMeeting => 'Lên lịch cuộc họp';

  @override
  String get meetScheduleMeetingHint => 'Chọn tên và thời gian cho lịch của bạn';

  @override
  String meetScreenFixtureFrames(int count) {
    return 'Số khung hình đã giải mã: $count';
  }

  @override
  String get meetScreenFixtureHint => 'Tham gia cuộc họp giả lập cục bộ và chia sẻ màn hình. Nội dung chỉ ở trên thiết bị này; theo dõi số khung hình nhận được.';

  @override
  String get meetScreenFixtureTitle => 'Kiểm thử chia sẻ màn hình gốc';

  @override
  String get meetScreenShareFailed => 'Chưa thể chia sẻ màn hình. Kiểm tra quyền ghi màn hình và thử lại.';

  @override
  String get meetScreenShareHint => 'Màn hình bạn chọn sẽ hiển thị với mọi người trong cuộc họp cho đến khi bạn dừng chia sẻ. Dùng hộp thoại hệ thống để chọn nội dung cần chia sẻ. Âm thanh hệ thống không được chia sẻ.';

  @override
  String get meetSearchHint => 'Tìm cuộc họp';

  @override
  String get meetSend => 'Gửi';

  @override
  String get meetSettings => 'Cài đặt cuộc họp';

  @override
  String get meetSfuEgress => 'Truyền âm thanh và video';

  @override
  String get meetShareConfirm => 'Đăng vào trò chuyện phòng họp';

  @override
  String get meetShareHint => 'Xem lại hoặc chỉnh sửa câu trả lời trước khi đăng vào trò chuyện phòng họp.';

  @override
  String get meetShareNotes => 'Chia sẻ ghi chú cuộc họp';

  @override
  String get meetShareScreen => 'Chia sẻ màn hình';

  @override
  String get meetShareWithEveryone => 'Chia sẻ với mọi người';

  @override
  String get meetStopSharing => 'Dừng chia sẻ';

  @override
  String get meetSubtitle => 'Lên lịch họp và truy cập bản ghi nhanh chóng.';

  @override
  String get meetSwitchCamera => 'Đổi máy ảnh';

  @override
  String get meetSwitchDevice => 'Chuyển sang thiết bị này';

  @override
  String get meetTimeAnnounceCritical => 'Cuộc họp còn 1 phút.';

  @override
  String get meetTimeAnnounceRevealed => 'Đã hiện đồng hồ cuộc họp. Còn dưới 1 giờ.';

  @override
  String get meetTimeAnnounceWarning => 'Cuộc họp còn 5 phút.';

  @override
  String meetTimeDeadline(String time) {
    return 'Cuộc họp kết thúc lúc $time.';
  }

  @override
  String get meetTimeExpired => 'Đã hết thời lượng cuộc họp';

  @override
  String get meetTimeInfoAction => 'Thời gian và gói cuộc họp';

  @override
  String meetTimeLimitDays(int days) {
    return '$days ngày';
  }

  @override
  String meetTimeLimitHours(int hours) {
    return '$hours giờ';
  }

  @override
  String get meetTimeLimitLabel => 'Giới hạn cuộc họp';

  @override
  String meetTimeLimitMinutes(int minutes) {
    return '$minutes phút';
  }

  @override
  String get meetTimeLimitUnlimited => 'Không giới hạn';

  @override
  String meetTimePlanLabel(String tier) {
    return 'Gói $tier';
  }

  @override
  String meetTimePlanSource(String workspace) {
    return 'Không gian làm việc: $workspace';
  }

  @override
  String get meetTimePlanUpgradeHint => 'Nâng cấp gói để họp lâu hơn và dùng tính năng AI.';

  @override
  String get meetTimePlanUpgradeHintApple => 'Quyền truy cập hiện tại chưa bao gồm thời lượng họp dài hơn và tính năng AI.';

  @override
  String get meetTimeRemaining => 'Thời gian họp còn lại';

  @override
  String meetTimeRemainingHours(int hours, int minutes) {
    return 'Còn $hours giờ $minutes phút';
  }

  @override
  String get meetTimeRemainingLabel => 'Thời gian còn lại';

  @override
  String meetTimeRemainingMinutes(int minutes) {
    return 'Còn $minutes phút';
  }

  @override
  String meetTimeRemainingSeconds(int seconds) {
    return 'Còn $seconds giây';
  }

  @override
  String get meetTimeUnlimited => 'Không giới hạn thời gian';

  @override
  String get meetTitle => 'Meet';

  @override
  String get meetUnmute => 'Bật micrô';

  @override
  String get meetUntitledMeeting => 'Cuộc họp chưa đặt tên';

  @override
  String get meetUpdated => 'Đã lưu cuộc họp.';

  @override
  String get meetWaitingForHost => 'Đang chờ người chủ trì cho phép tham gia';

  @override
  String get meetYou => 'Bạn';

  @override
  String get mfaApprovalApproveAction => 'Phê duyệt';

  @override
  String get mfaApprovalApprovedDescription => 'Trình duyệt có thể tiếp tục mà không cần mã từ ứng dụng xác thực.';

  @override
  String get mfaApprovalApprovedTitle => 'Đã phê duyệt MFA trên web';

  @override
  String get mfaApprovalDialogDescription => 'Xác nhận mã ghép đôi khớp với trang MFA trên web trước khi phê duyệt.';

  @override
  String get mfaApprovalFailed => 'Không thể phê duyệt yêu cầu MFA này.';

  @override
  String get mfaApprovalPairCodeLabel => 'Mã ghép đôi';

  @override
  String mfaApprovalPendingDescription(Object pairCode) {
    return 'Mã ghép đôi $pairCode đang chờ phê duyệt.';
  }

  @override
  String get mfaApprovalRequiresMobileMfa => 'Hãy xác minh MFA trong phiên di động này trước khi phê duyệt đăng nhập web.';

  @override
  String get mfaApprovalSettingsIdle => 'Mở màn hình này khi trang MFA trên web hiển thị mã ghép đôi. Yêu cầu đang chờ sẽ tự làm mới.';

  @override
  String get mfaApprovalSettingsTitle => 'Phê duyệt MFA web';

  @override
  String mfaApprovalPendingCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count đang chờ',
    );
    return '$_temp0';
  }

  @override
  String get mfaApprovalReviewAction => 'Xem';

  @override
  String get mfaCodeLabel => 'Mã gồm 6 chữ số';

  @override
  String get mfaInvalidCode => 'Mã xác thực không hợp lệ. Vui lòng thử lại.';

  @override
  String get mfaReviewSignIn => 'Xem yêu cầu đăng nhập';

  @override
  String get mfaSignOut => 'Đăng xuất';

  @override
  String get mfaSubtitle => 'Nhập mã từ ứng dụng xác thực của bạn';

  @override
  String get mfaTitle => 'Xác thực hai yếu tố';

  @override
  String get mfaVerify => 'Xác thực';

  @override
  String get miraChatTitle => 'Mira Chat';

  @override
  String get miraConsentAllow => 'Cho phép';

  @override
  String get miraConsentAttachmentBlocked => 'Hãy cho phép chia sẻ với Google Gemini để gửi nội dung này.';

  @override
  String get miraConsentBody => 'Câu trả lời của Mira được tạo bởi các mô hình Google Gemini. Để trả lời, Mira gửi những gì bạn chia sẻ đến Google thông qua máy chủ của Tuturuuu.';

  @override
  String get miraConsentCamera => 'Camera';

  @override
  String get miraConsentCameraDetail => 'Ảnh và video Live mà bạn bật';

  @override
  String get miraConsentLiveBlocked => 'Hãy cho phép chia sẻ với Google Gemini để bắt đầu Live.';

  @override
  String get miraConsentNotNow => 'Để sau';

  @override
  String get miraConsentPrivacyPolicy => 'Chính sách quyền riêng tư';

  @override
  String get miraConsentSaveFailed => 'Không thể lưu lựa chọn của bạn. Hãy kiểm tra kết nối và thử lại.';

  @override
  String get miraConsentScreen => 'Màn hình';

  @override
  String get miraConsentScreenDetail => 'Màn hình của bạn trong lúc bạn chia sẻ';

  @override
  String miraConsentSettingsAllowedOn(String date) {
    return 'Cần cho câu trả lời trên đám mây, giọng nói và Live của Mira. Đã cho phép ngày $date.';
  }

  @override
  String get miraConsentSettingsError => 'Không thể cập nhật cài đặt này. Hãy thử lại.';

  @override
  String get miraConsentSettingsFootnote => 'Khi tắt, Mira sẽ ngừng gửi mọi nội dung mới đến Google. Mô hình trên thiết bị vẫn hoạt động ngoại tuyến.';

  @override
  String get miraConsentSettingsSummary => 'Cần cho câu trả lời trên đám mây, giọng nói và Live của Mira.';

  @override
  String get miraConsentSettingsTitle => 'Chia sẻ dữ liệu với Google Gemini';

  @override
  String get miraConsentText => 'Văn bản';

  @override
  String get miraConsentTextDetail => 'Tin nhắn và tệp đính kèm của bạn';

  @override
  String get miraConsentTitle => 'Chia sẻ dữ liệu với Google Gemini?';

  @override
  String get miraConsentVoice => 'Giọng nói';

  @override
  String get miraConsentVoiceDetail => 'Tin nhắn thoại và âm thanh Live';

  @override
  String get miraConsentWhatIsSent => 'Những gì được gửi';

  @override
  String get miraConsentWhy => 'Mục đích: chỉ để tạo câu trả lời của Mira cho bạn. Không có gì được gửi cho đến khi bạn cho phép. Bạn có thể tắt bất cứ lúc nào trong Cài đặt › Quyền riêng tư.';

  @override
  String get miraLiveTitle => 'Mira';

  @override
  String get miraReportAction => 'Báo cáo câu trả lời này';

  @override
  String get miraReportDescription => 'Chúng tôi sẽ xem xét câu trả lời này và tin nhắn trước đó để cải thiện Mira.';

  @override
  String get miraReportDetailsLabel => 'Chi tiết (không bắt buộc)';

  @override
  String get miraReportDetailsPlaceholder => 'Lẽ ra Mira nên trả lời thế nào?';

  @override
  String get miraReportFailed => 'Không thể gửi báo cáo. Hãy thử lại.';

  @override
  String get miraReportRateLimited => 'Bạn đã gửi quá nhiều báo cáo. Hãy thử lại sau.';

  @override
  String get miraReportReasonHarmful => 'Có hại hoặc không an toàn';

  @override
  String get miraReportReasonHate => 'Xúc phạm hoặc thù ghét';

  @override
  String get miraReportReasonInaccurate => 'Sai hoặc bịa đặt';

  @override
  String get miraReportReasonOther => 'Lý do khác';

  @override
  String get miraReportReasonSexual => 'Nội dung tình dục';

  @override
  String get miraReportSend => 'Gửi báo cáo';

  @override
  String get miraReportSent => 'Đã gửi báo cáo';

  @override
  String get miraReportTitle => 'Báo cáo câu trả lời này';

  @override
  String get navApps => 'Ứng dụng';

  @override
  String get navAssistant => 'Trợ lý';

  @override
  String get navBack => 'Quay lại';

  @override
  String get navCalendar => 'Lịch';

  @override
  String get navFinance => 'Tài chính';

  @override
  String get navHabits => 'Thói quen';

  @override
  String get navHome => 'Trang chủ';

  @override
  String get navMira => 'Mira';

  @override
  String get navMore => 'Thêm';

  @override
  String get navSettings => 'Cài đặt';

  @override
  String get navTasks => 'Công việc';

  @override
  String get navTimer => 'Bấm giờ';

  @override
  String get navYou => 'Bạn';

  @override
  String get notesArchive => 'Lưu trữ ghi chú';

  @override
  String get notesArchiveEmpty => 'Ghi chú đã lưu trữ sẽ xuất hiện ở đây.';

  @override
  String get notesArchiveTab => 'Lưu trữ';

  @override
  String get notesChecklist => 'Danh sách kiểm tra';

  @override
  String get notesConfirmPassphrase => 'Xác nhận mật khẩu';

  @override
  String get notesConfirmPin => 'Xác nhận mã PIN';

  @override
  String get notesConvertToTask => 'Chuyển thành công việc';

  @override
  String get notesCreateTask => 'Tạo công việc';

  @override
  String get notesDelete => 'Xóa ghi chú';

  @override
  String get notesDeleteDescription => 'Xóa vĩnh viễn ghi chú này? Bạn không thể hoàn tác.';

  @override
  String get notesDeleteError => 'Không thể xóa ghi chú này. Hãy thử lại.';

  @override
  String get notesDeviceKeyUnavailable => 'Ghi chú này được khóa trên thiết bị khác. Hãy mở ở đó hoặc dùng passkey hay QR từ điện thoại trên web.';

  @override
  String get notesDeviceLockDescription => 'Dùng Face ID hoặc Touch ID để mở hằng ngày. Khóa khôi phục được lưu an toàn để mở bằng passkey trên thiết bị khác. Bạn cũng có thể chuyển quyền truy cập bằng QR.';

  @override
  String get notesDeviceUnlockReason => 'Mở khóa ghi chú riêng tư';

  @override
  String get notesDone => 'Xong';

  @override
  String get notesEdit => 'Sửa ghi chú';

  @override
  String get notesEditLink => 'Liên kết';

  @override
  String get notesEmpty => 'Chưa có ghi chú. Hãy ghi lại ý tưởng đầu tiên.';

  @override
  String get notesHighlight => 'Tô sáng';

  @override
  String get notesInbox => 'Hộp thư đến';

  @override
  String get notesIncorrectPassphrase => 'Không thể mở ghi chú. Hãy kiểm tra mật khẩu.';

  @override
  String get notesIncorrectPin => 'Không thể mở ghi chú. Hãy kiểm tra mã PIN hoặc thử lại sau.';

  @override
  String get notesInsertButton => 'Chèn';

  @override
  String get notesInsertLink => 'Chèn liên kết';

  @override
  String get notesInsertTable => 'Chèn bảng';

  @override
  String get notesLinkEvents => 'Sự kiện';

  @override
  String get notesLinkFinance => 'Tài chính';

  @override
  String get notesLinkMeetings => 'Cuộc họp';

  @override
  String get notesLinkTasks => 'Công việc';

  @override
  String get notesLinkText => 'Văn bản liên kết';

  @override
  String get notesLinkUrl => 'Liên kết đến công việc, sự kiện, cuộc họp hoặc trang web';

  @override
  String get notesLinkWork => 'Liên kết công việc';

  @override
  String get notesLoadError => 'Không thể tải ghi chú. Kéo xuống để thử lại.';

  @override
  String get notesLock => 'Khóa ghi chú';

  @override
  String get notesLockDescription => 'Đặt mật khẩu để mã hóa ghi chú trên các thiết bị. Hãy giữ an toàn vì không thể khôi phục.';

  @override
  String get notesLocked => 'Ghi chú đã khóa';

  @override
  String get notesNew => 'Ghi chú mới';

  @override
  String get notesNoLinkResults => 'Không có mục phù hợp';

  @override
  String get notesOlder => 'Cũ hơn';

  @override
  String get notesOpenLink => 'Mở';

  @override
  String get notesOpenLocked => 'Mở ghi chú đã khóa';

  @override
  String get notesPasskeyUnlockFailed => 'Không thể mở bằng passkey của tài khoản này. Hãy thử lại hoặc dùng điện thoại ban đầu.';

  @override
  String get notesPassphrase => 'Mật khẩu';

  @override
  String get notesPassphraseRequirements => 'Dùng ít nhất 8 ký tự và nhập mật khẩu giống nhau.';

  @override
  String get notesPin => 'Mã PIN 6 chữ số';

  @override
  String get notesPinLockDescription => 'Dùng mã PIN 6 chữ số trên thiết bị này. Có thể mở ở nơi khác bằng passkey hoặc chuyển khóa từ điện thoại qua QR.';

  @override
  String get notesPinRequirements => 'Nhập cùng một mã PIN 6 chữ số hai lần.';

  @override
  String get notesPinUnlockDescription => 'Nhập mã PIN 6 chữ số của ghi chú.';

  @override
  String get notesPrevious30Days => '30 ngày trước';

  @override
  String get notesPrevious7Days => '7 ngày trước';

  @override
  String get notesRestore => 'Khôi phục ghi chú';

  @override
  String get notesSaveError => 'Không thể lưu ghi chú. Nội dung bạn sửa vẫn còn ở đây.';

  @override
  String get notesSaveLink => 'Lưu liên kết';

  @override
  String get notesSearch => 'Tìm ghi chú';

  @override
  String get notesSearchWork => 'Tìm mục liên kết';

  @override
  String get notesSelectChecklistItem => 'Đặt con trỏ trong một mục kiểm tra để chuyển đổi.';

  @override
  String get notesStartWriting => 'Bắt đầu viết...';

  @override
  String get notesTaskBoard => 'Bảng';

  @override
  String get notesTaskCreateError => 'Không thể tạo công việc. Hãy thử lại.';

  @override
  String get notesTaskList => 'Danh sách';

  @override
  String get notesTaskLoadError => 'Không thể tải nơi lưu công việc. Hãy thử lại.';

  @override
  String get notesTaskNoBoards => 'Không có bảng công việc trong không gian này.';

  @override
  String get notesTaskNoLists => 'Bảng này chưa có danh sách công việc.';

  @override
  String get notesTitle => 'Ghi chú';

  @override
  String get notesToday => 'Hôm nay';

  @override
  String get notesTransferApprove => 'Chia sẻ khóa mở';

  @override
  String notesTransferConfirmDescription(String host) {
    return 'Chia sẻ khóa mở ghi chú này với $host?';
  }

  @override
  String get notesTransferFailed => 'Không thể chuyển khóa ghi chú. Hãy thử mã QR mới.';

  @override
  String get notesTransferInvalidCode => 'Mã này không khớp với ghi chú hiện tại.';

  @override
  String get notesTransferOriginalDeviceOnly => 'Hãy quét mã trên điện thoại đã khóa ghi chú hoặc mở trực tiếp trên web bằng passkey.';

  @override
  String get notesTransferScanDescription => 'Quét mã QR hiển thị trên ghi chú đã khóa ở web.';

  @override
  String get notesTransferTitle => 'Mở khóa trên web';

  @override
  String get notesUnlock => 'Bỏ khóa';

  @override
  String get notesUnlockDescription => 'Nhập mật khẩu ghi chú để xem nội dung.';

  @override
  String get notesUntitled => 'Ghi chú chưa đặt tên';

  @override
  String get notesUseDeviceLock => 'Dùng Face ID hoặc Touch ID';

  @override
  String get notesUsePassphrase => 'Dùng mật khẩu riêng';

  @override
  String get notesUsePin => 'Dùng mã PIN 6 chữ số';

  @override
  String get notesVoiceActions => 'Việc cần làm được đề xuất';

  @override
  String get notesVoiceAnalyze => 'Chép lời và phân tích';

  @override
  String get notesVoiceCredits => 'Sử dụng tín dụng AI cá nhân của bạn. Xem lại kết quả trước khi lưu.';

  @override
  String get notesVoiceDecisions => 'Quyết định';

  @override
  String get notesVoiceDelete => 'Xóa kết quả ghi âm riêng tư';

  @override
  String get notesVoiceEvidence => 'Bằng chứng từ bản chép lời';

  @override
  String get notesVoiceFailed => 'Không thể bắt đầu phân tích. Thử lại với bản ghi âm này khi vẫn còn khả dụng.';

  @override
  String get notesVoiceNew => 'Ghi âm ghi chú khác';

  @override
  String get notesVoiceNoSpeech => 'Không phát hiện lời nói. Hãy ghi âm lại khi sẵn sàng.';

  @override
  String get notesVoicePermission => 'Cần quyền truy cập micrô để ghi âm ghi chú.';

  @override
  String get notesVoiceProcessing => 'Đang chép lời và tạo ghi chú…';

  @override
  String get notesVoiceProposalNotice => 'Các đề xuất cần được bạn xem lại. Lưu ghi chú không tạo công việc hoặc sự kiện lịch. Ghi chú trong không gian nhóm có thể hiển thị với thành viên.';

  @override
  String get notesVoiceQuestions => 'Câu hỏi còn mở';

  @override
  String get notesVoiceRecommendations => 'Khuyến nghị';

  @override
  String get notesVoiceRecord => 'Ghi âm ghi chú';

  @override
  String get notesVoiceRecordingError => 'Không thể thu bản ghi âm. Vui lòng thử lại.';

  @override
  String get notesVoiceReview => 'Xem lại ghi chú ghi âm';

  @override
  String get notesVoiceReviewRequired => 'Cần kiểm tra quá trình xử lý. Yêu cầu có phí sẽ không được tự động lặp lại.';

  @override
  String get notesVoiceSave => 'Lưu ghi chú vào không gian này';

  @override
  String get notesVoiceSaved => 'Đã lưu ghi chú ghi âm';

  @override
  String get notesVoiceSummary => 'Tóm tắt';

  @override
  String get notesVoiceTranscript => 'Bản chép lời';

  @override
  String get notesVoiceUnavailable => 'Không thể cập nhật phân tích ghi âm. Kết quả hiện có vẫn được giữ lại.';

  @override
  String get notesYesterday => 'Hôm qua';

  @override
  String get notificationSecurityAppLabel => 'Bảo mật';

  @override
  String get notificationTaskAppLabel => 'Công việc';

  @override
  String get notificationWorkspaceAppLabel => 'Không gian làm việc';

  @override
  String get notificationsAcceptInvite => 'Chấp nhận';

  @override
  String get notificationsArchive => 'Lưu trữ';

  @override
  String get notificationsArchiveAll => 'Lưu trữ tất cả';

  @override
  String get notificationsArchiveAllError => 'Không thể lưu trữ thông báo lúc này';

  @override
  String get notificationsArchiveEmptyMessage => 'Thông báo đã đọc sẽ chuyển vào đây sau khi bạn xử lý xong.';

  @override
  String get notificationsArchiveEmptyTitle => 'Không có thông báo đã lưu trữ';

  @override
  String notificationsDaysAgo(int count) {
    return '$count ngày trước';
  }

  @override
  String get notificationsDeclineInvite => 'Từ chối';

  @override
  String get notificationsGroupEarlier => 'Trước đó';

  @override
  String get notificationsGroupLastWeek => '7 ngày qua';

  @override
  String get notificationsGroupToday => 'Hôm nay';

  @override
  String get notificationsGroupYesterday => 'Hôm qua';

  @override
  String notificationsHoursAgo(int count) {
    return '$count giờ trước';
  }

  @override
  String get notificationsInbox => 'Hộp thư';

  @override
  String get notificationsInboxEmptyMessage => 'Hoạt động mới, nhắc đến và lời mời sẽ xuất hiện ở đây.';

  @override
  String get notificationsInboxEmptyTitle => 'Không có thông báo chưa đọc';

  @override
  String get notificationsInviteAccepted => 'Đã chấp nhận lời mời';

  @override
  String get notificationsInviteActionError => 'Không thể cập nhật lời mời lúc này';

  @override
  String get notificationsInviteDeclined => 'Đã từ chối lời mời';

  @override
  String get notificationsJustNow => 'Vừa xong';

  @override
  String get notificationsLoadErrorMessage => 'Vui lòng thử lại sau ít phút.';

  @override
  String get notificationsLoadErrorTitle => 'Không thể tải thông báo';

  @override
  String get notificationsLoadingMore => 'Đang tải thêm...';

  @override
  String get notificationsMarkRead => 'Đánh dấu đã đọc';

  @override
  String get notificationsMarkUnread => 'Đánh dấu chưa đọc';

  @override
  String notificationsMinutesAgo(int count) {
    return '$count phút trước';
  }

  @override
  String get notificationsOpenRequestAction => 'Mở yêu cầu';

  @override
  String get notificationsOpenTaskAction => 'Mở công việc';

  @override
  String get notificationsOpenUnsupported => 'Thông báo này chưa thể mở trên mobile';

  @override
  String notificationsSubtitle(int count) {
    return '$count chưa đọc';
  }

  @override
  String get notificationsFilterAll => 'Tất cả';

  @override
  String get notificationsFilterUnread => 'Chưa đọc';

  @override
  String get notificationsFilterRead => 'Đã đọc';

  @override
  String get notificationsMarkAllRead => 'Đánh dấu tất cả là đã đọc';

  @override
  String get notificationsMarkedRead => 'Đã đánh dấu là đã đọc';

  @override
  String get notificationsMarkedUnread => 'Đã đánh dấu là chưa đọc';

  @override
  String get notificationsUndo => 'Hoàn tác';

  @override
  String get notificationsAllEmptyTitle => 'Chưa có thông báo';

  @override
  String get notificationsAllCaughtUp => 'Bạn đã xem hết thông báo';

  @override
  String get notificationsRetryFailedSync => 'Đồng bộ thất bại. Chạm để thử lại';

  @override
  String get notificationsRetryPendingSync => 'Đang chờ đồng bộ. Chạm để thử lại';

  @override
  String get notificationsReadEmptyTitle => 'Chưa có thông báo đã đọc';

  @override
  String get notificationsOfflineTitle => 'Bạn đang ngoại tuyến';

  @override
  String get notificationsOfflineMessage => 'Hãy kết nối internet để tải thông báo.';

  @override
  String get notificationsOfflineBanner => 'Đang ngoại tuyến. Đang hiển thị thông báo đã lưu.';

  @override
  String get notificationsRefreshFailed => 'Không thể làm mới thông báo';

  @override
  String get notificationsRefreshing => 'Đang làm mới thông báo';

  @override
  String get notificationsTargetUnavailable => 'Mục này không còn khả dụng.';

  @override
  String get notificationsSettings => 'Cài đặt thông báo';

  @override
  String get notificationsTitle => 'Thông báo';

  @override
  String offlineAvailableItems(int items, int snapshots) {
    return '$items mục đã lập chỉ mục riêng biệt trong $snapshots bản chụp đã lưu';
  }

  @override
  String get offlineBrowseStoredItems => 'Xem các mục đã lưu';

  @override
  String get offlineBytesExplanation => 'Kích thước là số byte nội dung đã lưu, gồm bản chụp và bản sao. Chi phí lưu trữ trên đĩa, kích thước tải dự kiến và số byte truyền qua mạng chưa rõ.';

  @override
  String get offlineChangesDiscard => 'Bỏ thay đổi trên máy';

  @override
  String get offlineChangesDiscardConfirm => 'Thao tác này xóa thay đổi đang chờ trên thiết bị. Nó không hoàn tác dữ liệu mà máy chủ có thể đã nhận.';

  @override
  String get offlineChangesEmpty => 'Mọi thay đổi đã được đồng bộ';

  @override
  String get offlineChangesRetry => 'Thử lại';

  @override
  String get offlineChangesReview => 'Hãy kiểm tra thao tác này trên thiết bị khác trước khi thử lại. Có thể máy chủ đã nhận được thao tác.';

  @override
  String get offlineChangesTitle => 'Thay đổi ngoại tuyến';

  @override
  String get offlineClearScopeDescription => 'Chỉ xóa dữ liệu đệm của tài khoản và không gian làm việc này. Các thao tác ghi đang chờ vẫn được giữ. Giới hạn lưu trữ áp dụng cho toàn bộ thiết bị.';

  @override
  String get offlineCoverageUnknown => 'Lần tải thông thường có thể chỉ chứa một phần bộ sưu tập. Tổng số mục chỉ hiển thị khi các trang đã lưu nhất quán. Tải xuống chỉ bao phủ các bộ sưu tập được hỗ trợ, không phải mọi tài nguyên của ứng dụng.';

  @override
  String get offlineDependencyAmbiguous => 'Nhiều thao tác tạo đang chờ dùng cùng một mục cục bộ. Hãy kiểm tra thay đổi này.';

  @override
  String get offlineDependencyContract => 'Đang chờ máy chủ hỗ trợ. Thay đổi đã được lưu và sẽ tự động thử lại.';

  @override
  String get offlineDependencyCycle => 'Các thay đổi liên quan phụ thuộc lẫn nhau. Hãy kiểm tra các mục tham chiếu.';

  @override
  String get offlineDependencyInvalid => 'Thay đổi đã lưu có dữ liệu không hợp lệ. Hãy kiểm tra trước khi đồng bộ.';

  @override
  String get offlineDependencyMissing => 'Một mục cục bộ liên quan đã bị hủy hoặc xóa. Hãy kiểm tra thay đổi này.';

  @override
  String get offlineDependencyWaiting => 'Đang chờ các thay đổi liên quan. Đồng bộ sẽ tự động tiếp tục.';

  @override
  String get offlineDownloadRetryHint => 'Thử tải lại để làm mới dữ liệu đã lưu.';

  @override
  String get offlineEditConflict => 'Cần xem lại trước khi đồng bộ';

  @override
  String get offlineEditFailed => 'Đồng bộ thất bại';

  @override
  String get offlineEditQueued => 'Đang chờ đồng bộ';

  @override
  String get offlineEditSyncing => 'Đang đồng bộ…';

  @override
  String get offlineEvictDescription => 'Chỉ xóa bản chụp của mô-đun này trong tài khoản và không gian làm việc đã chọn. Các thao tác ghi đang chờ vẫn được giữ. Tải lại để khôi phục dữ liệu ngoại tuyến.';

  @override
  String get offlineEvictTitle => 'Xóa dữ liệu đã lưu của mô-đun';

  @override
  String offlineExpectedTotal(int count) {
    return 'Tổng số mục truy vấn máy chủ báo cáo: $count. Con số này không xác nhận dữ liệu đã được tải đầy đủ.';
  }

  @override
  String get offlineExpectedTotalUnknown => 'Tổng số mục truy vấn máy chủ báo cáo: chưa rõ.';

  @override
  String offlineFreshness(int stale, int expired) {
    return '$stale bản chụp cũ · $expired bản chụp hết hạn còn được lưu để dùng ngoại tuyến';
  }

  @override
  String get offlineInventoryError => 'Không thể kiểm tra hoặc cập nhật dữ liệu đã lưu. Hãy thử lại.';

  @override
  String offlineLastFetch(String time) {
    return 'Lần tải gần nhất: $time';
  }

  @override
  String offlineLogicalBytes(String bytes) {
    return '$bytes byte nội dung';
  }

  @override
  String get offlineModuleDetails => 'Dữ liệu đã lưu và cài đặt';

  @override
  String get offlineNoMatchingItems => 'Không có mục đã lưu phù hợp.';

  @override
  String get offlineNoStoredItems => 'Không có bộ sưu tập đã lưu phù hợp.';

  @override
  String get offlinePauseDownloads => 'Tạm dừng tải xuống';

  @override
  String offlinePendingCoverage(int count) {
    return '$count thay đổi đang chờ. Chúng được lưu riêng và không được tính là mục đã tải.';
  }

  @override
  String get offlinePreferencesTitle => 'Tùy chọn ngoại tuyến';

  @override
  String get offlinePreparationCacheAll => 'Tải tất cả';

  @override
  String get offlinePreparationDescription => 'Tải dữ liệu không gian làm việc để dùng ngoại tuyến. Bộ nhớ đệm chịu giới hạn lưu trữ; tệp và dịch vụ trực tuyến vẫn có thể cần kết nối.';

  @override
  String get offlinePreparationDownloading => 'Đang tải';

  @override
  String get offlinePreparationFailed => 'Tải thất bại';

  @override
  String offlinePreparationLastSuccess(String time) {
    return 'Lần tải gần nhất: $time';
  }

  @override
  String get offlinePreparationNeedsRefresh => 'Cần làm mới';

  @override
  String offlinePreparationProgress(int completed, int total) {
    return 'Đã tải $completed/$total mô-đun';
  }

  @override
  String get offlinePreparationQueued => 'Chưa tải';

  @override
  String get offlinePreparationReady => 'Đã tải';

  @override
  String get offlinePreparationTitle => 'Dữ liệu ngoại tuyến';

  @override
  String get offlinePreparationUnavailable => 'Không khả dụng';

  @override
  String get offlinePreparationWaiting => 'Đang chờ';

  @override
  String get offlineRefreshModule => 'Tải xuống / làm mới';

  @override
  String get offlineResumeDownloads => 'Tiếp tục các lượt tải chưa hoàn tất';

  @override
  String get offlineSearchItems => 'Tìm các mục đã lưu theo tên hoặc ID';

  @override
  String get offlineSearchStored => 'Tìm bộ sưu tập đã lưu';

  @override
  String get offlineSectionDescription => 'Tải xuống, dữ liệu đã lưu và thay đổi chưa đồng bộ của tài khoản và không gian làm việc hiện tại.';

  @override
  String get offlineSectionTitle => 'Ngoại tuyến';

  @override
  String get offlineStorageNeedsWorkspace => 'Chọn không gian làm việc để xem hoặc xóa dữ liệu đã lưu. Giới hạn lưu trữ áp dụng cho thiết bị này.';

  @override
  String get offlineStorageScope => 'Giới hạn lưu trữ áp dụng cho thiết bị này. Xóa bộ nhớ đệm giữ lại các thay đổi đang chờ.';

  @override
  String offlineStoredItemId(String id) {
    return 'ID mục: $id';
  }

  @override
  String get passwordLabel => 'Mật khẩu';

  @override
  String get profileAccountStatus => 'Trạng thái tài khoản';

  @override
  String get profileAccountStatusDescription => 'Chi tiết thành viên và xác minh của tài khoản này.';

  @override
  String get profileActive => 'Hoạt động';

  @override
  String get profileAddBanner => 'Thêm ảnh bìa';

  @override
  String get profileAvatar => 'Ảnh đại diện';

  @override
  String get profileAvatarActionDescription => 'Chọn ảnh mới hoặc làm mới ảnh hiện đang gắn với tài khoản.';

  @override
  String get profileAvatarDescription => 'Tải lên ảnh đại diện của bạn';

  @override
  String get profileAvatarPickerDescription => 'Chọn nơi lấy ảnh đại diện mới của bạn.';

  @override
  String get profileAvatarRemoveError => 'Không thể xóa ảnh đại diện';

  @override
  String get profileAvatarRemoveSuccess => 'Đã xóa ảnh đại diện';

  @override
  String get profileAvatarSectionTitle => 'Ảnh đại diện';

  @override
  String get profileAvatarSet => 'Đã gắn ảnh';

  @override
  String get profileAvatarUpdateError => 'Không thể cập nhật ảnh đại diện';

  @override
  String get profileAvatarUpdateSuccess => 'Cập nhật ảnh đại diện thành công';

  @override
  String get profileBanner => 'Ảnh bìa hồ sơ';

  @override
  String get profileBannerDescription => 'Thêm ảnh ngang để cá nhân hóa hồ sơ của bạn.';

  @override
  String get profileCancel => 'Hủy';

  @override
  String get profileChangeAvatar => 'Thay đổi ảnh đại diện';

  @override
  String get profileChangeBanner => 'Đổi ảnh bìa';

  @override
  String get profileCurrentEmail => 'Email hiện tại';

  @override
  String get profileDangerAction => 'Nguy hiểm';

  @override
  String get profileDisplayName => 'Tên hiển thị';

  @override
  String get profileDisplayNameDescription => 'Tên này xuất hiện ở các bề mặt cộng tác trong ứng dụng.';

  @override
  String get profileDisplayNameHint => 'Tên hiển thị của bạn';

  @override
  String get profileDisplayNameRequired => 'Tên hiển thị không được để trống';

  @override
  String profileDurationHours(int hours) {
    return '$hours giờ';
  }

  @override
  String profileDurationHoursMinutes(int hours, int minutes) {
    return '$hours giờ $minutes phút';
  }

  @override
  String profileDurationMinutes(int minutes) {
    return '$minutes phút';
  }

  @override
  String get profileEmail => 'Email';

  @override
  String get profileEmailDescription => 'Khi cập nhật email, thư xác nhận sẽ được gửi đến cả địa chỉ cũ và mới.';

  @override
  String get profileEmailHint => 'example@tuturuuu.com';

  @override
  String profileEmailPendingChange(String email) {
    return 'Đang chờ đổi sang $email';
  }

  @override
  String get profileEmailUpdateNote => 'Email xác nhận sẽ được gửi đến cả hai địa chỉ';

  @override
  String get profileFocusTime => 'Thời gian tập trung';

  @override
  String get profileFocusTimeNone => 'Chưa có thời gian theo dõi';

  @override
  String get profileFullName => 'Tên đầy đủ';

  @override
  String get profileFullNameDescription => 'Dùng tên pháp lý hoặc tên đầy đủ bạn muốn lưu trong hồ sơ tài khoản.';

  @override
  String get profileFullNameHint => 'Tên đầy đủ của bạn';

  @override
  String get profileFullNameRequired => 'Tên đầy đủ không được để trống';

  @override
  String get profileIdentitySectionDescription => 'Giữ các thông tin cốt lõi mà mọi người thấy về tài khoản của bạn luôn cập nhật.';

  @override
  String get profileIdentitySectionTitle => 'Danh tính';

  @override
  String get profileInvalidEmail => 'Vui lòng nhập địa chỉ email hợp lệ';

  @override
  String get profileLoading => 'Đang tải hồ sơ...';

  @override
  String get profileMemberSince => 'Thành viên từ';

  @override
  String get profileMissingValue => 'Chưa đặt';

  @override
  String get profileMoreActivity => 'Xem thêm';

  @override
  String get profileNewEmail => 'Email mới';

  @override
  String get profileNoSharedActivity => 'Chưa có ai chia sẻ hoạt động tại đây.';

  @override
  String get profilePrivateByDefault => 'Chỉ bạn mới xem được hoạt động của mình.';

  @override
  String get profileRemoveAvatar => 'Xóa ảnh đại diện';

  @override
  String get profileRemoveAvatarDescription => 'Xóa ảnh hiện tại khỏi hồ sơ tài khoản của bạn.';

  @override
  String get profileRemoveBanner => 'Gỡ ảnh bìa';

  @override
  String get profileRemoveConfirm => 'Xóa ảnh đại diện?';

  @override
  String get profileSave => 'Lưu';

  @override
  String profileShareActivityConsent(String workspace) {
    return 'Chia sẻ tổng thời gian và hoạt động hằng ngày tại $workspace với các thành viên. Hoạt động cá nhân và tại không gian khác vẫn riêng tư. Bạn có thể ngừng chia sẻ bất cứ lúc nào.';
  }

  @override
  String get profileShareActivityTitle => 'Chia sẻ hoạt động';

  @override
  String get profileSharedActivityUnavailable => 'Hoạt động này không còn khả dụng.';

  @override
  String profileSharedWithWorkspace(String workspace) {
    return 'Đang chia sẻ với $workspace';
  }

  @override
  String get profileStatus => 'Trạng thái';

  @override
  String get profileStatusUnknown => 'Không rõ';

  @override
  String get profileTimelineDescription => 'Hoạt động tạo trong không gian làm việc này trong 30 ngày qua. Sự kiện lịch là hoạt động của không gian làm việc.';

  @override
  String get profileTimelineEmpty => 'Không có hoạt động gần đây trong không gian này';

  @override
  String get profileTimelineKindNote => 'Ghi chú';

  @override
  String get profileTimelineKindTask => 'Công việc';

  @override
  String get profileTimelineKindTransaction => 'Giao dịch';

  @override
  String get profileTimelineKindWorkspaceEvent => 'Sự kiện không gian làm việc';

  @override
  String get profileTimelineLimited => 'Chỉ hiển thị hoạt động gần đây. Một số nguồn đã đạt giới hạn hiển thị.';

  @override
  String get profileTimelineLoadedEnd => 'Đã hiển thị toàn bộ hoạt động đã tải';

  @override
  String get profileTimelinePartial => 'Một số hoạt động chưa hiển thị.';

  @override
  String get profileTimelineTab => 'Dòng thời gian';

  @override
  String get profileTimelineTitle => 'Dòng thời gian';

  @override
  String get profileTimelineToday => 'Hôm nay';

  @override
  String get profileTimelineUnavailable => 'Không thể làm mới hoạt động.';

  @override
  String get profileTimelineYesterday => 'Hôm qua';

  @override
  String get profileTitle => 'Hồ sơ';

  @override
  String get profileAbout => 'Giới thiệu';

  @override
  String get profileAddAnotherAccount => 'Thêm tài khoản khác';

  @override
  String get profileHelpFeedback => 'Trợ giúp và góp ý';

  @override
  String get profileNotifications => 'Thông báo';

  @override
  String get profileSecurityDevices => 'Bảo mật và thiết bị';

  @override
  String get profileTimelineClearFilters => 'Xóa bộ lọc';

  @override
  String get profileTimelineFilteredEmpty => 'Không có hoạt động nào khớp với bộ lọc';

  @override
  String get profileTimelineSearch => 'Tìm hoạt động';

  @override
  String get profileTimelineSourceAll => 'Tất cả';

  @override
  String get profileTimelineSourceCalendar => 'Lịch';

  @override
  String get profileTimelineSourceFinance => 'Tài chính';

  @override
  String get profileTimelineSourceNotes => 'Ghi chú';

  @override
  String get profileTimelineSourceTasks => 'Công việc';

  @override
  String profileTrackedMinutes(int minutes) {
    return 'Đã theo dõi $minutes phút';
  }

  @override
  String get profileUpdateError => 'Không thể cập nhật hồ sơ';

  @override
  String get profileUpdateSuccess => 'Cập nhật hồ sơ thành công';

  @override
  String get profileUploadAvatar => 'Tải lên ảnh đại diện';

  @override
  String get profileVerification => 'Xác minh';

  @override
  String get profileVerified => 'Đã xác thực';

  @override
  String get profileWorkspaceActivity => 'Hoạt động trong không gian làm việc';

  @override
  String get qrLoginApproveAction => 'Phê duyệt';

  @override
  String qrLoginApproveDescription(Object origin, Object userEmail) {
    return 'Phê duyệt đăng nhập QR từ $origin bằng $userEmail.';
  }

  @override
  String get qrLoginApproveFailed => 'Không thể phê duyệt lần đăng nhập QR này.';

  @override
  String get qrLoginApproveTitle => 'Phê duyệt đăng nhập QR';

  @override
  String get qrLoginApprovedDescription => 'Thiết bị còn lại hiện có thể hoàn tất đăng nhập.';

  @override
  String get qrLoginApprovedTitle => 'Đã phê duyệt đăng nhập QR';

  @override
  String get qrLoginCameraUnavailable => 'Máy ảnh không khả dụng.';

  @override
  String get qrLoginInvalidCode => 'Hướng máy ảnh vào mã QR đăng nhập Tuturuuu.';

  @override
  String get qrLoginLocalAuthFailed => 'Xác thực cục bộ đã bị hủy hoặc thất bại.';

  @override
  String get qrLoginLocalAuthReason => 'Phê duyệt đăng nhập QR Tuturuuu.';

  @override
  String get qrLoginMobileApproved => 'QR đã được phê duyệt. Đang đăng nhập...';

  @override
  String get qrLoginMobileButton => 'Đăng nhập bằng QR di động';

  @override
  String get qrLoginMobileDescription => 'Mở Tuturuuu trên điện thoại đã đăng nhập và quét mã này.';

  @override
  String get qrLoginMobileExpired => 'Mã QR đã hết hạn. Hãy tạo mã mới.';

  @override
  String get qrLoginMobileLoading => 'Đang tạo mã QR...';

  @override
  String get qrLoginMobileRetry => 'Tạo mã QR mới';

  @override
  String get qrLoginMobileTitle => 'Đăng nhập bằng QR di động';

  @override
  String get qrLoginMobileWaiting => 'Đang chờ phê duyệt...';

  @override
  String get qrLoginRequiresAppLock => 'Bật khóa ứng dụng trước khi phê duyệt đăng nhập QR.';

  @override
  String get qrLoginScanAgain => 'Quét lại';

  @override
  String get qrLoginScannerDescription => 'Quét mã QR hiển thị trên một màn hình đăng nhập Tuturuuu khác.';

  @override
  String get qrLoginScannerTitle => 'Quét QR đăng nhập';

  @override
  String get qrLoginSettingsDescription => 'Quét mã QR trên màn hình đăng nhập khác và phê duyệt bằng khóa ứng dụng.';

  @override
  String get qrLoginSettingsDisabledDescription => 'Bật khóa ứng dụng trước khi quét mã QR đăng nhập.';

  @override
  String get qrLoginSettingsTitle => 'Quét QR đăng nhập';

  @override
  String get qrLoginHubSubtitle => 'Đăng nhập trên màn hình khác';

  @override
  String get qrLoginApproveSite => 'Trang web';

  @override
  String get qrLoginApproveAccount => 'Tài khoản';

  @override
  String get reminders12h => 'Trước 12 giờ';

  @override
  String get reminders1d => 'Trước 1 ngày';

  @override
  String get reminders1h => 'Trước 1 giờ';

  @override
  String get reminders3d => 'Trước 3 ngày';

  @override
  String get reminders3h => 'Trước 3 giờ';

  @override
  String remindersAllDayEvent(String title) {
    return 'Sự kiện cả ngày: $title';
  }

  @override
  String remindersCalendarTiming(String when) {
    return 'Lịch: $when';
  }

  @override
  String get remindersEnableNotifications => 'Bật thông báo';

  @override
  String get remindersEventTitle => 'Sự kiện lịch';

  @override
  String get remindersIn12h => 'Còn 12 giờ';

  @override
  String get remindersIn1d => 'Ngày mai';

  @override
  String get remindersIn1h => 'Còn 1 giờ';

  @override
  String get remindersIn3d => 'Còn 3 ngày';

  @override
  String get remindersIn3h => 'Còn 3 giờ';

  @override
  String remindersLastChecked(String time) {
    return 'Kiểm tra lần cuối: $time';
  }

  @override
  String get remindersNeverChecked => 'Đang chờ cập nhật lần đầu';

  @override
  String remindersNext(String time) {
    return 'Lời nhắc tiếp theo: $time';
  }

  @override
  String remindersOccurrenceDetails(String leadTime, String occurrence) {
    return '$leadTime · $occurrence';
  }

  @override
  String get remindersPermissionOff => 'Đã tắt thông báo trên thiết bị';

  @override
  String get remindersPermissionOn => 'Đã bật thông báo trên thiết bị';

  @override
  String get remindersRefresh => 'Cập nhật ngay';

  @override
  String get remindersRefreshFailed => 'Không thể cập nhật lời nhắc. Các lời nhắc đã lên lịch vẫn được giữ.';

  @override
  String get remindersRefreshing => 'Đang kiểm tra công việc và sự kiện…';

  @override
  String remindersScheduledCount(int count) {
    return 'Đã lên lịch $count lời nhắc';
  }

  @override
  String get remindersStatusTitle => 'Trạng thái nhắc nhở';

  @override
  String get remindersSystemNote => 'Thông báo đã lên lịch có thể xuất hiện khi ứng dụng đóng. Mục mới hoặc thay đổi được kiểm tra khi mở hay quay lại ứng dụng; thời điểm cập nhật nền tùy thuộc thiết bị.';

  @override
  String remindersTaskDue(String occurrence) {
    return 'Hạn $occurrence';
  }

  @override
  String remindersTaskDueIn(String leadTime, String occurrence) {
    return '$leadTime đến hạn · $occurrence';
  }

  @override
  String get remindersTaskDueToday => 'Đến hạn hôm nay';

  @override
  String remindersTaskGroupMore(int count) {
    return '+$count công việc khác';
  }

  @override
  String remindersTaskGroupTitle(int count) {
    return '$count công việc sắp đến hạn';
  }

  @override
  String remindersTaskOverdue(String occurrence) {
    return 'Quá hạn từ $occurrence';
  }

  @override
  String remindersTaskOverdueGroupTitle(int count) {
    return '$count công việc quá hạn';
  }

  @override
  String get remindersTaskTitle => 'Hạn công việc';

  @override
  String get remindersTiming => 'Nhắc tôi';

  @override
  String get remindersTitle => 'Nhắc nhở';

  @override
  String remindersUpcomingEvent(String when, String title) {
    return '$when: $title';
  }

  @override
  String get requiredMfaEnrollDescription => 'Quản trị viên yêu cầu xác minh hai bước. Thêm tài khoản này vào ứng dụng xác thực để tiếp tục.';

  @override
  String get requiredMfaEnrollTitle => 'Bảo vệ tài khoản của bạn';

  @override
  String get requiredMfaError => 'Không thể hoàn tất xác minh. Vui lòng thử lại.';

  @override
  String get requiredMfaRecoveryDescription => 'Quản trị viên đã đặt lại bảo mật tài khoản. Hãy đăng nhập lại trước khi thiết lập hoặc xác minh ứng dụng xác thực.';

  @override
  String get requiredMfaRecoveryTitle => 'Đăng nhập lại để bảo vệ tài khoản';

  @override
  String get requiredMfaSecretLabel => 'Nhập khóa thiết lập này vào ứng dụng xác thực. Không chia sẻ khóa này.';

  @override
  String get requiredMfaSignInAgain => 'Đăng nhập lại';

  @override
  String get requiredMfaStart => 'Thiết lập ứng dụng xác thực';

  @override
  String get requiredMfaVerify => 'Xác minh và tiếp tục';

  @override
  String get securityCheckDismiss => 'Để sau';

  @override
  String get securityCheckPanelMessage => 'Cloudflare cần bạn chạm một lần để tiếp tục. Trang này vẫn mở.';

  @override
  String get securityCheckPanelTitle => 'Kiểm tra bảo mật nhanh';

  @override
  String get securityConnect => 'Kết nối';

  @override
  String get securityConnectionsDescription => 'Chọn cách đăng nhập. Giữ ít nhất một tài khoản đã kết nối.';

  @override
  String get securityConnectionsTitle => 'Tài khoản đã kết nối';

  @override
  String get securityConnectionsLoadFailedTitle => 'Không thể tải các tài khoản đã liên kết';

  @override
  String get securityCurrentSession => 'Phiên hiện tại';

  @override
  String get securityDisconnect => 'Ngắt kết nối';

  @override
  String get securityDisconnectDescription => 'Bạn sẽ không thể đăng nhập bằng tài khoản đã kết nối này nữa.';

  @override
  String get securityRevokeDescription => 'Các thiết bị được chọn sẽ cần đăng nhập lại.';

  @override
  String get securityRevokeOthers => 'Đăng xuất các phiên khác';

  @override
  String get securityRevokeSession => 'Đăng xuất phiên này';

  @override
  String get securitySessionsDescription => 'Xem các thiết bị đang đăng nhập. Đăng xuất phiên khác không làm đăng xuất thiết bị này.';

  @override
  String get securitySessionsTitle => 'Phiên đăng nhập và kết nối';

  @override
  String get securityUnknownDevice => 'Thiết bị không xác định';

  @override
  String get securityHubSignInSection => 'Đăng nhập & thiết bị';

  @override
  String get securityHubProtectionSection => 'Bảo vệ ứng dụng';

  @override
  String get securityHubOtherSection => 'Khác';

  @override
  String get securitySessionsHubSubtitle => 'Thiết bị đang đăng nhập và tài khoản liên kết';

  @override
  String get securitySessionsThisDevice => 'Thiết bị này';

  @override
  String get securitySessionsRecent => 'Hoạt động gần đây';

  @override
  String get securitySessionsOlder => 'Cũ hơn';

  @override
  String get securitySessionsNoOthersTitle => 'Không có phiên nào khác';

  @override
  String get securitySessionsNoOthersMessage => 'Chỉ thiết bị này đang đăng nhập.';

  @override
  String get securitySessionsLoadFailedTitle => 'Không thể tải các phiên';

  @override
  String get securitySessionsLoadFailedMessage => 'Kiểm tra kết nối rồi thử lại.';

  @override
  String get securitySessionsRefreshFailed => 'Không thể làm mới các phiên và tài khoản đã liên kết.';

  @override
  String get securitySessionsActionFailed => 'Không thể hoàn tất thay đổi. Hãy thử lại.';

  @override
  String get securitySessionActiveNow => 'Đang hoạt động';

  @override
  String securitySessionMinutesAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count phút trước',
    );
    return '$_temp0';
  }

  @override
  String securitySessionHoursAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count giờ trước',
    );
    return '$_temp0';
  }

  @override
  String get securitySessionYesterday => 'Hôm qua';

  @override
  String securitySessionDaysAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count ngày trước',
    );
    return '$_temp0';
  }

  @override
  String securitySessionWeeksAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tuần trước',
    );
    return '$_temp0';
  }

  @override
  String get securitySessionShowDetails => 'Hiện chi tiết';

  @override
  String get securitySessionHideDetails => 'Ẩn chi tiết';

  @override
  String get securitySessionLastActive => 'Hoạt động lần cuối';

  @override
  String get securitySessionSignedIn => 'Đăng nhập lúc';

  @override
  String get securitySessionIpAddress => 'Địa chỉ IP';

  @override
  String get securitySessionUserAgent => 'Chuỗi user agent';

  @override
  String get securitySessionSignOut => 'Đăng xuất';

  @override
  String securitySessionSignOutNamed(String device) {
    return 'Đăng xuất $device';
  }

  @override
  String securitySessionSignOutConfirmTitle(String device) {
    return 'Đăng xuất $device?';
  }

  @override
  String get securitySessionSignOutConfirmMessage => 'Thiết bị đó sẽ cần đăng nhập lại.';

  @override
  String get securitySessionSignedOut => 'Đã đăng xuất phiên';

  @override
  String get securitySessionsSignOutOthers => 'Đăng xuất tất cả phiên khác';

  @override
  String get securitySessionsSignOutOthersConfirmTitle => 'Đăng xuất tất cả phiên khác?';

  @override
  String get securitySessionsSignOutOthersConfirmMessage => 'Mọi thiết bị và trình duyệt khác sẽ cần đăng nhập lại. Thiết bị này vẫn được giữ đăng nhập.';

  @override
  String get securitySessionsSignOutOthersAction => 'Đăng xuất tất cả phiên khác';

  @override
  String get securitySessionsSignedOutOthers => 'Đã đăng xuất các phiên khác';

  @override
  String get securitySessionsStaysSignedIn => 'Thiết bị này vẫn được giữ đăng nhập.';

  @override
  String securitySessionClientOn(String client, String platform) {
    return '$client trên $platform';
  }

  @override
  String get securitySessionTuturuuuApp => 'Ứng dụng Tuturuuu';

  @override
  String get securitySessionDesktopApp => 'Ứng dụng máy tính';

  @override
  String securitySessionWithContext(String label, String context) {
    return '$label ($context)';
  }

  @override
  String securitySessionWithContextOrdinal(String label, String context, int ordinal) {
    return '$label ($context, #$ordinal)';
  }

  @override
  String securitySessionOrdinal(String label, int ordinal) {
    return '$label (#$ordinal)';
  }

  @override
  String securityConnectProvider(String provider) {
    return 'Kết nối $provider';
  }

  @override
  String securityDisconnectNamed(String provider) {
    return 'Ngắt kết nối $provider';
  }

  @override
  String get selectImageSource => 'Chọn nguồn ảnh';

  @override
  String get settingsAboutSectionDescription => 'Thông tin bản phát hành và sản phẩm của bản dựng này.';

  @override
  String get settingsAboutSectionTitle => 'Giới thiệu ứng dụng';

  @override
  String get settingsAboutSummary => 'Tuturuuu mobile giữ các công cụ không gian làm việc, trợ lý và luồng làm việc hằng ngày luôn trong tầm tay.';

  @override
  String get settingsAboutTab => 'Giới thiệu';

  @override
  String get settingsAccountSectionDescription => 'Truy cập hồ sơ và điều khiển phiên đăng nhập.';

  @override
  String get settingsAccountSectionTitle => 'Tài khoản';

  @override
  String get settingsDeleteAccount => 'Xóa tài khoản';

  @override
  String get settingsAccountTab => 'Tài khoản';

  @override
  String get settingsAppPreferences => 'Tùy chọn ứng dụng';

  @override
  String get settingsDiagnostics => 'Chẩn đoán';

  @override
  String get settingsDiagnosticActionFailed => 'Không thể thực hiện thao tác. Vui lòng thử lại.';

  @override
  String get settingsDiagnosticEnvironment => 'Môi trường';

  @override
  String get settingsDiagnosticUser => 'ID người dùng đang đăng nhập';

  @override
  String get settingsDiagnosticWorkspace => 'ID không gian làm việc';

  @override
  String get settingsDiagnosticOrigins => 'Địa chỉ API';

  @override
  String get settingsDiagnosticVerbose => 'Ghi nhật ký chi tiết';

  @override
  String get settingsDiagnosticSlowNetwork => 'Mô phỏng mạng chậm';

  @override
  String get settingsDiagnosticNetwork => 'Yêu cầu gần đây';

  @override
  String get settingsDiagnosticCalendarSession => 'Không thể xác minh phiên đăng nhập Lịch';

  @override
  String get settingsDiagnosticCalendarCredential => 'Không có thông tin xác thực cho cổng Lịch';

  @override
  String get settingsDiagnosticCalendarTimeout => 'Lịch mất quá nhiều thời gian để phản hồi';

  @override
  String get settingsDiagnosticCalendarUnreachable => 'Không thể kết nối với Lịch';

  @override
  String get settingsDiagnosticCalendarHttpFailure => 'Lịch đã trả về lỗi';

  @override
  String get settingsDiagnosticCalendarResponse => 'Lịch đã trả về phản hồi không hợp lệ';

  @override
  String get settingsDiagnosticLogs => 'Nhật ký';

  @override
  String get settingsDiagnosticExport => 'Xuất dữ liệu chẩn đoán';

  @override
  String get settingsDiagnosticSend => 'Gửi dữ liệu chẩn đoán';

  @override
  String get settingsDiagnosticQueued => 'Dữ liệu chẩn đoán đang chờ tải lên.';

  @override
  String get settingsDiagnosticOptInFirst => 'Hãy bật báo cáo độ ổn định trong Cài đặt trước.';

  @override
  String get settingsDiagnosticSendUnavailable => 'Dữ liệu chẩn đoán không khả dụng hoặc vừa được đưa vào hàng đợi. Vui lòng thử lại sau.';

  @override
  String get settingsDiagnosticEmpty => 'Không có mục nào gần đây.';

  @override
  String get settingsDiagnosticSync => 'Trạng thái đồng bộ';

  @override
  String get settingsDiagnosticSyncNever => 'chưa bao giờ';

  @override
  String settingsDiagnosticSyncDomain(String domain, int resources, String lastSynced, int failures) {
    String _temp0 = intl.Intl.pluralLogic(
      failures,
      locale: localeName,
      other: '$failures lần lỗi',
    );
    return '$domain ($resources): đồng bộ lần cuối $lastSynced, $_temp0';
  }

  @override
  String settingsDiagnosticSyncRetry(String time) {
    return 'thử lại sau $time';
  }

  @override
  String get settingsAppVersion => 'Phiên bản ứng dụng';

  @override
  String get appearanceAccentAmber => 'Hổ phách';

  @override
  String get appearanceAccentBlue => 'Xanh dương';

  @override
  String get appearanceAccentGreen => 'Xanh lá';

  @override
  String get appearanceAccentIndigo => 'Chàm';

  @override
  String get appearanceAccentNeutral => 'Trung tính';

  @override
  String get appearanceAccentOrange => 'Cam';

  @override
  String get appearanceAccentRose => 'Hồng';

  @override
  String get appearanceAccentTeal => 'Xanh mòng két';

  @override
  String get appearanceAccentTheme => 'Theo chủ đề';

  @override
  String get appearanceAccentTitle => 'Màu nhấn';

  @override
  String get appearanceAccentViolet => 'Tím';

  @override
  String get appearanceAnimate => 'Nền chuyển động';

  @override
  String get appearanceAnimateDescription => 'Các đốm màu trôi chậm. Tốn thêm một chút pin.';

  @override
  String get appearanceAnimateReducedMotion => 'Tùy chọn Giảm chuyển động đang bật nên nền sẽ đứng yên.';

  @override
  String get appearanceBackgroundBlobs => 'Đốm màu';

  @override
  String get appearanceBackgroundGradient => 'Dải màu';

  @override
  String get appearanceBackgroundSolid => 'Trơn';

  @override
  String get appearanceBackgroundTitle => 'Nền';

  @override
  String get appearanceCornersRounded => 'Bo tròn';

  @override
  String get appearanceCornersSoft => 'Bo nhẹ';

  @override
  String get appearanceCornersSquare => 'Vuông';

  @override
  String get appearanceCornersTitle => 'Góc bo';

  @override
  String get appearanceDensityComfortable => 'Thoải mái';

  @override
  String get appearanceDensityCompact => 'Gọn';

  @override
  String get appearanceDensityTitle => 'Mật độ';

  @override
  String get appearanceDeviceOverride => 'Dùng giao diện riêng trên thiết bị này';

  @override
  String get appearanceDeviceOverrideDescription => 'Thay đổi tại đây chỉ áp dụng cho thiết bị này, không đồng bộ với tài khoản.';

  @override
  String get appearanceExperimentalTitle => 'Giao diện thử nghiệm';

  @override
  String get appearanceFeedbackTitle => 'Phản hồi và chuyển động';

  @override
  String get appearanceHapticsDescription => 'Rung nhẹ khi bạn chọn, vuốt hoặc xác nhận.';

  @override
  String get appearanceIntensity => 'Cường độ';

  @override
  String get appearanceModeTitle => 'Chế độ';

  @override
  String get appearanceNew => 'Mới';

  @override
  String get appearancePreviewTitle => 'Xem trước';

  @override
  String get appearanceReduceMotion => 'Giảm chuyển động';

  @override
  String get appearanceReduceMotionDescription => 'Luôn giảm hiệu ứng chuyển động, kể cả khi cài đặt hệ thống đang tắt.';

  @override
  String get appearanceReset => 'Khôi phục mặc định';

  @override
  String get appearanceResetDone => 'Đã khôi phục giao diện mặc định';

  @override
  String get appearanceSidebarCollapsed => 'Thu gọn';

  @override
  String get appearanceSidebarExpanded => 'Mở rộng';

  @override
  String get appearanceSidebarHover => 'Mở rộng khi rê chuột';

  @override
  String get appearanceSidebarLocalOverride => 'Dùng thanh bên riêng trên thiết bị này';

  @override
  String get appearanceSidebarMinimal => 'Tối giản';

  @override
  String get appearanceSidebarOpen => 'Mở thanh bên';

  @override
  String get appearanceSidebarTitle => 'Thanh bên';

  @override
  String get appearanceSoftness => 'Độ mềm';

  @override
  String get appearanceSorbetPaletteTitle => 'Bảng màu';

  @override
  String get appearanceSorbetPresetBlueberry => 'Việt quất';

  @override
  String get appearanceSorbetPresetGraphite => 'Than chì';

  @override
  String get appearanceSorbetPresetHighContrast => 'Tương phản cao';

  @override
  String get appearanceSorbetPresetLagoon => 'Đầm phá';

  @override
  String get appearanceSorbetPresetLavender => 'Oải hương';

  @override
  String get appearanceSorbetPresetMango => 'Xoài';

  @override
  String get appearanceSorbetPresetMatcha => 'Trà xanh';

  @override
  String get appearanceSorbetPresetMidnight => 'Nửa đêm';

  @override
  String get appearanceSorbetPresetRose => 'Hồng';

  @override
  String get appearanceSorbetPresetSorbet => 'Sorbet';

  @override
  String get appearanceSorbetRadiusRound => 'Tròn';

  @override
  String get appearanceSorbetRadiusSharp => 'Vuông';

  @override
  String get appearanceSorbetRadiusSoft => 'Mềm';

  @override
  String get appearanceSorbetToggle => 'Dùng giao diện Sorbet';

  @override
  String get appearanceStyleDescription => 'Thay đổi cách trang chuyển và danh sách cuộn. Màu sắc và bố cục giữ nguyên trên mọi thiết bị.';

  @override
  String get appearanceStyleIos => 'Kiểu iOS';

  @override
  String get appearanceStyleMaterial => 'Kiểu Material';

  @override
  String get appearanceStyleTitle => 'Phong cách';

  @override
  String get appearanceStyleTuturuuu => 'Tuturuuu';

  @override
  String get appearanceSurfaceOpacity => 'Độ đục của thẻ';

  @override
  String get appearanceSurfacesTitle => 'Bề mặt';

  @override
  String get appearanceTextFontInterfaceDefault => 'Theo thiết kế';

  @override
  String get appearanceTextFontTitle => 'Phông chữ';

  @override
  String get appearanceTextSample => 'Công việc, ghi chú và lịch của bạn.';

  @override
  String get appearanceTextSizeDecrease => 'Giảm cỡ chữ';

  @override
  String get appearanceTextSizeIncrease => 'Tăng cỡ chữ';

  @override
  String get appearanceTextSizeReset => 'Đặt lại cỡ chữ';

  @override
  String get appearanceTextSizeTitle => 'Cỡ chữ';

  @override
  String get appearanceTextTitle => 'Chữ';

  @override
  String get appearanceThemeAurora => 'Cực quang';

  @override
  String get appearanceThemeBlossom => 'Hoa đào';

  @override
  String get appearanceThemeClassic => 'Cổ điển';

  @override
  String get appearanceThemeEmber => 'Than hồng';

  @override
  String get appearanceThemeForest => 'Rừng xanh';

  @override
  String get appearanceThemeMono => 'Đơn sắc';

  @override
  String get appearanceThemeOcean => 'Đại dương';

  @override
  String get appearanceThemeSunset => 'Hoàng hôn';

  @override
  String get appearanceThemesTitle => 'Chủ đề';

  @override
  String get settingsAppearance => 'Giao diện';

  @override
  String get settingsProfileEdit => 'Sửa hồ sơ';

  @override
  String get settingsProfileManageWorkspace => 'Không gian';

  @override
  String settingsProfileWorkspaceCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'không gian',
    );
    return '$_temp0';
  }

  @override
  String get settingsAppearanceLanguage => 'Giao diện và ngôn ngữ';

  @override
  String get settingsBuildLabel => 'Bản dựng';

  @override
  String get settingsCalendar => 'Lịch';

  @override
  String get settingsCalendarTimezone => 'Lịch và múi giờ';

  @override
  String get settingsCurrentWorkspace => 'Không gian làm việc hiện tại';

  @override
  String get settingsCurrentWorkspaceDescription => 'Chọn không gian làm việc bạn đang dùng lúc này.';

  @override
  String get settingsDangerSectionDescription => 'Đăng xuất và kết thúc quyền truy cập trên thiết bị này.';

  @override
  String get settingsDangerSectionTitle => 'Phiên đăng nhập';

  @override
  String get settingsDataStatusCached => 'Đã lưu';

  @override
  String get settingsDataStatusLabel => 'Dữ liệu';

  @override
  String get settingsDataStatusLive => 'Trực tiếp';

  @override
  String get settingsDataStatusRefreshing => 'Đang làm mới';

  @override
  String get settingsDefaultWorkspace => 'Không gian mặc định';

  @override
  String get settingsDefaultWorkspaceDescription => 'Ứng dụng sẽ mở vào đây mặc định mỗi lần khởi động.';

  @override
  String get settingsFinanceAmounts => 'Số tiền tài chính';

  @override
  String get settingsFinanceAmountsDescription => 'Hiện hoặc ẩn số dư và số tiền giao dịch trên toàn bộ màn hình tài chính.';

  @override
  String get settingsFirstDayAuto => 'Tự động';

  @override
  String get settingsFirstDayAutoDescription => 'Dùng mặc định của không gian làm việc hoặc ngôn ngữ khi có thể.';

  @override
  String get settingsFirstDayMonday => 'Thứ hai';

  @override
  String get settingsFirstDayOfWeek => 'Ngày đầu tuần';

  @override
  String get settingsFirstDayOfWeekDescription => 'Kiểm soát cách lịch và tổng kết tuần bắt đầu.';

  @override
  String get settingsFirstDaySaturday => 'Thứ bảy';

  @override
  String get settingsFirstDaySunday => 'Chủ nhật';

  @override
  String get settingsGeneralGroup => 'Chung';

  @override
  String get settingsHaptics => 'Phản hồi rung';

  @override
  String get settingsHeroDescription => 'Thiết lập cá nhân, ngữ cảnh không gian làm việc và thông tin bản phát hành trong một nơi.';

  @override
  String get settingsInfrastructureSectionDescription => 'Các điều khiển toàn nền tảng chỉ có trong không gian làm việc nội bộ.';

  @override
  String get settingsInfrastructureSectionTitle => 'Hạ tầng';

  @override
  String get settingsLanguage => 'Ngôn ngữ';

  @override
  String get settingsLanguageDescription => 'Chọn ngôn ngữ sử dụng trong toàn bộ ứng dụng.';

  @override
  String get settingsLanguageEnglish => 'Tiếng Anh';

  @override
  String get settingsLanguageSystem => 'Mặc định hệ thống';

  @override
  String get settingsLanguageSystemDescription => 'Tự động theo ngôn ngữ của thiết bị.';

  @override
  String get settingsLanguageVietnamese => 'Tiếng Việt';

  @override
  String get settingsLicenseVersionDescription => 'Đối chiếu phiên bản đã cài khi xem thông báo.';

  @override
  String get settingsLicenseViewerDescription => 'Duyệt các giấy phép Flutter, plugin và package có trong bản dựng này.';

  @override
  String get settingsLicenseViewerTitle => 'Mở trình xem giấy phép';

  @override
  String get settingsLicensesSectionDescription => 'Xem các thông báo phần mềm bên thứ ba được đóng gói trong ứng dụng.';

  @override
  String get settingsLicensesSectionTitle => 'Giấy phép mã nguồn mở';

  @override
  String get settingsLicensesTab => 'Giấy phép';

  @override
  String get settingsMinutesUnit => 'phút';

  @override
  String get settingsMobileVersions => 'Phiên bản di động';

  @override
  String get settingsMobileVersionsAccessDeniedDescription => 'Bạn cần quyền quản lý vai trò trong không gian làm việc nội bộ để quản lý chính sách phiên bản di động.';

  @override
  String get settingsMobileVersionsAccessDeniedTitle => 'Cần quyền truy cập';

  @override
  String get settingsMobileVersionsAndroidDescription => 'Đặt ngưỡng Play Store và lời nhắc cập nhật cho người dùng Android.';

  @override
  String get settingsMobileVersionsAndroidOtpDescription => 'Cho phép đăng nhập ứng dụng Android bằng mã xác thực email.';

  @override
  String get settingsMobileVersionsAndroidTitle => 'Android';

  @override
  String get settingsMobileVersionsEffectiveVersion => 'Phiên bản hiệu lực';

  @override
  String get settingsMobileVersionsEffectiveVersionDescription => 'Các phiên bản thấp hơn ngưỡng này sẽ thấy lời nhắc cập nhật.';

  @override
  String get settingsMobileVersionsIosDescription => 'Đặt ngưỡng App Store và lời nhắc cập nhật cho người dùng iPhone và iPad.';

  @override
  String get settingsMobileVersionsIosOtpDescription => 'Cho phép đăng nhập ứng dụng iOS bằng mã xác thực email.';

  @override
  String get settingsMobileVersionsIosTitle => 'iOS';

  @override
  String get settingsMobileVersionsLoadError => 'Không thể tải chính sách phiên bản di động.';

  @override
  String get settingsMobileVersionsMinimumVersion => 'Phiên bản tối thiểu';

  @override
  String get settingsMobileVersionsMinimumVersionDescription => 'Các phiên bản thấp hơn ngưỡng này buộc phải cập nhật mới được tiếp tục.';

  @override
  String get settingsMobileVersionsOtpEnabled => 'Bật đăng nhập OTP';

  @override
  String get settingsMobileVersionsPageDescription => 'Quản lý phiên bản hiệu lực và tối thiểu mà ứng dụng di động sẽ áp dụng trước khi người dùng có thể tiếp tục, cùng với cờ triển khai OTP cho di động và web.';

  @override
  String get settingsMobileVersionsSave => 'Lưu thay đổi';

  @override
  String get settingsMobileVersionsSaveError => 'Không thể lưu chính sách phiên bản di động.';

  @override
  String get settingsMobileVersionsSaveSuccess => 'Đã lưu chính sách phiên bản di động.';

  @override
  String get settingsMobileVersionsSaving => 'Đang lưu...';

  @override
  String get settingsMobileVersionsStoreUrl => 'URL cửa hàng';

  @override
  String get settingsMobileVersionsStoreUrlDescription => 'Bắt buộc khi đặt một trong hai ngưỡng phiên bản.';

  @override
  String get settingsMobileVersionsStoreUrlPlaceholder => 'https://apps.apple.com/app/id123456789';

  @override
  String get settingsMobileVersionsTileDescription => 'Quản lý phiên bản hiệu lực, tối thiểu và cờ triển khai OTP cho ứng dụng di động.';

  @override
  String get settingsMobileVersionsTitle => 'Phiên bản di động';

  @override
  String get settingsMobileVersionsValidationEffectiveAtLeastMinimum => 'Phiên bản hiệu lực phải lớn hơn hoặc bằng phiên bản tối thiểu.';

  @override
  String get settingsMobileVersionsValidationStoreUrlRequired => 'URL cửa hàng là bắt buộc khi có đặt phiên bản.';

  @override
  String get settingsMobileVersionsValidationVersionFormat => 'Dùng định dạng phiên bản x.y.z.';

  @override
  String get settingsMobileVersionsVersionPlaceholder => '1.2.3';

  @override
  String get settingsMobileVersionsWebOtpDescription => 'Cho phép trang đăng nhập web marketing dùng đăng nhập bằng mã xác thực email.';

  @override
  String get settingsMobileVersionsWebOtpTitle => 'OTP Web';

  @override
  String get settingsMobileVersionsWorkspaceRequiredDescription => 'Chuyển sang không gian làm việc nội bộ để quản lý chính sách phiên bản di động của nền tảng.';

  @override
  String get settingsMobileVersionsWorkspaceRequiredTitle => 'Cần không gian nội bộ';

  @override
  String get settingsNavApp => 'Ứng dụng';

  @override
  String get settingsNavWorkspace => 'Không gian làm việc';

  @override
  String get settingsNavYou => 'Bạn';

  @override
  String get settingsNoEmail => 'Không có email';

  @override
  String get settingsNoWorkspaceSelected => 'Chưa chọn không gian làm việc';

  @override
  String get settingsNotificationsInteraction => 'Thông báo và tương tác';

  @override
  String get settingsPackageLabel => 'Gói';

  @override
  String get settingsPreferencesSectionDescription => 'Ngôn ngữ, giao diện và mặc định lịch.';

  @override
  String get settingsPreferencesSectionTitle => 'Tùy chọn';

  @override
  String get settingsPreferencesTab => 'Tùy chọn';

  @override
  String get settingsProductSettings => 'Cài đặt ứng dụng';

  @override
  String get settingsProfile => 'Hồ sơ';

  @override
  String get settingsProfileDescription => 'Quản lý thông tin cá nhân và ảnh đại diện của bạn.';

  @override
  String get settingsPullToRefreshAction => 'Làm mới ngay';

  @override
  String get settingsQuickDefaultWorkspace => 'Không gian mặc định';

  @override
  String get settingsQuickOpenProfile => 'Mở hồ sơ';

  @override
  String get settingsQuickSwitchWorkspace => 'Đổi hiện tại';

  @override
  String get settingsReleaseHistoryDescription => 'Xem những thay đổi của từng phiên bản, kể cả khi không có mạng.';

  @override
  String get settingsReleaseHistoryUnavailable => 'Hiện không thể xem lịch sử phát hành.';

  @override
  String get settingsReleaseNoDetails => 'Phiên bản này không có ghi chú thay đổi chi tiết.';

  @override
  String get settingsSignOut => 'Đăng xuất';

  @override
  String get settingsSignOutConfirm => 'Bạn có chắc muốn đăng xuất không?';

  @override
  String get settingsSignOutDescription => 'Kết thúc phiên đăng nhập trên thiết bị này.';

  @override
  String get settingsSignedInAs => 'Đăng nhập bằng';

  @override
  String get settingsSupportGroup => 'Trợ giúp và tài khoản';

  @override
  String get settingsSwitchWorkspace => 'Chuyển không gian làm việc';

  @override
  String get settingsSwitchWorkspaceDescription => 'Di chuyển giữa ngữ cảnh cá nhân và nhóm.';

  @override
  String get settingsTheme => 'Giao diện';

  @override
  String get settingsThemeDark => 'Tối';

  @override
  String get settingsThemeDescription => 'Điều chỉnh giao diện ứng dụng theo thiết bị và sở thích của bạn.';

  @override
  String get settingsThemeLight => 'Sáng';

  @override
  String get settingsThemeSystem => 'Hệ thống';

  @override
  String get settingsThemeSystemDescription => 'Tự động theo giao diện của thiết bị.';

  @override
  String get settingsTimezone => 'Múi giờ cá nhân';

  @override
  String get settingsTimezoneAccountPending => 'Đang chờ tài khoản của bạn.';

  @override
  String get settingsTimezoneAuto => 'Tự động';

  @override
  String get settingsTimezoneDescription => 'Múi giờ cá nhân ưu tiên hơn múi giờ không gian làm việc. Tự động dùng mặc định không gian làm việc, sau đó thiết bị.';

  @override
  String get settingsTimezoneAutoShort => 'Tự động';

  @override
  String get settingsTimezoneCityHoChiMinh => 'TP. Hồ Chí Minh';

  @override
  String get settingsTimezoneError => 'Không thể tải hoặc lưu múi giờ. Hãy thử lại hoặc sửa tùy chọn đã tải.';

  @override
  String get settingsTimezoneLoading => 'Đang xác định múi giờ…';

  @override
  String get settingsTimezoneRateLimited => 'Quá nhiều yêu cầu. Vui lòng chờ trước khi thử lại.';

  @override
  String settingsTimezoneRateLimitedDetails(Object details) {
    return 'Chi tiết giới hạn: $details';
  }

  @override
  String get settingsTimezoneRateLimitedChallenge => 'Phản hồi cho biết có thử thách bảo mật của Vercel. Vui lòng liên hệ hỗ trợ nếu tình trạng này tiếp diễn.';

  @override
  String get settingsTimezoneRateLimitedUpstream => 'Phản hồi này không xác định giới hạn của ứng dụng. Phản hồi có thể đến từ dịch vụ thượng nguồn hoặc lớp biên mạng; chưa rõ nguồn chính xác.';

  @override
  String settingsTimezoneRateLimitedRetryAfter(int seconds) {
    return 'Máy chủ yêu cầu chờ $seconds giây trước khi thử lại.';
  }

  @override
  String get settingsTimezoneRetry => 'Thử lại múi giờ';

  @override
  String get settingsTimezoneSearch => 'Tìm múi giờ';

  @override
  String get settingsTimezoneUnknown => 'Chưa xác định';

  @override
  String get settingsTitle => 'Cài đặt';

  @override
  String get settingsVersionLabel => 'Phiên bản';

  @override
  String get settingsVersionTileDescription => 'Bản phát hành hiện được cài trên thiết bị này.';

  @override
  String get settingsWhatsNew => 'Có gì mới';

  @override
  String get settingsWhatsNewDescription => 'Các thay đổi trong từng phiên bản đã phát hành.';

  @override
  String get settingsWorkspaceAccessTitle => 'Quyền truy cập';

  @override
  String get settingsWorkspaceActive => 'Đang hoạt động';

  @override
  String get settingsWorkspaceAvatar => 'Ảnh đại diện không gian làm việc';

  @override
  String get settingsWorkspaceAvatarDescription => 'Tải ảnh mới lên hoặc xóa ảnh hiện tại.';

  @override
  String get settingsWorkspaceAvatarRemovePending => 'Ảnh hiện tại sẽ bị xóa khi bạn lưu.';

  @override
  String get settingsWorkspaceDefaultCurrencyDescription => 'Dùng một loại tiền tệ mặc định cho các luồng tài chính và hóa đơn trong không gian làm việc này.';

  @override
  String get settingsWorkspaceDefaultCurrencyField => 'Tiền tệ';

  @override
  String get settingsWorkspaceDefaultCurrencyTitle => 'Tiền tệ mặc định';

  @override
  String get settingsWorkspaceMembersAccessDenied => 'Bạn cần quyền quản lý thành viên để dùng mục này.';

  @override
  String settingsWorkspaceMembersActiveSection(int count) {
    return 'Thành viên ($count)';
  }

  @override
  String get settingsWorkspaceMembersCreatorChip => 'Chủ sở hữu';

  @override
  String get settingsWorkspaceMembersCreatorRemovalRefused => 'Không thể xóa người tạo không gian làm việc.';

  @override
  String get settingsWorkspaceMembersEmailField => 'Email';

  @override
  String get settingsWorkspaceMembersEmailInvalid => 'Hãy nhập email hợp lệ.';

  @override
  String get settingsWorkspaceMembersEmailPlaceholder => 'name@example.com';

  @override
  String get settingsWorkspaceMembersEmpty => 'Chưa có thành viên.';

  @override
  String get settingsWorkspaceMembersInviteAction => 'Mời';

  @override
  String get settingsWorkspaceMembersInviteSent => 'Đã gửi lời mời.';

  @override
  String get settingsWorkspaceMembersLastManagerLeaveRefused => 'Bạn là người duy nhất có quyền quản lý thành viên trong không gian làm việc này. Hãy cấp quyền đó cho một thành viên khác trước.';

  @override
  String get settingsWorkspaceMembersLastManagerRemovalRefused => 'Phải có ít nhất một thành viên có quyền quản lý thành viên. Hãy cấp quyền đó cho một thành viên khác trước.';

  @override
  String get settingsWorkspaceMembersLinkAction => 'Tạo link';

  @override
  String get settingsWorkspaceMembersLinkActive => 'Đang hoạt động';

  @override
  String get settingsWorkspaceMembersLinkCopied => 'Đã sao chép liên kết mời.';

  @override
  String get settingsWorkspaceMembersLinkCopy => 'Sao chép';

  @override
  String get settingsWorkspaceMembersLinkCreated => 'Đã tạo liên kết mời.';

  @override
  String get settingsWorkspaceMembersLinkDeleteMessage => 'Xóa liên kết mời này?';

  @override
  String get settingsWorkspaceMembersLinkDeleteTitle => 'Xóa link';

  @override
  String get settingsWorkspaceMembersLinkExpired => 'Hết hạn';

  @override
  String get settingsWorkspaceMembersLinkFull => 'Đầy';

  @override
  String get settingsWorkspaceMembersLinkLimitField => 'Số lượt dùng tối đa';

  @override
  String get settingsWorkspaceMembersLinkLimitInvalid => 'Hãy nhập số nguyên dương.';

  @override
  String get settingsWorkspaceMembersLinkLimitPlaceholder => 'Để trống nếu không giới hạn';

  @override
  String get settingsWorkspaceMembersLinkNever => 'Không hết hạn';

  @override
  String get settingsWorkspaceMembersLinksEmpty => 'Chưa có liên kết mời.';

  @override
  String get settingsWorkspaceMembersLinksSection => 'Liên kết mời';

  @override
  String get settingsWorkspaceMembersPendingChip => 'Đang chờ';

  @override
  String get settingsWorkspaceMembersPendingEmpty => 'Không có lời mời nào đang chờ.';

  @override
  String settingsWorkspaceMembersPendingSection(int count) {
    return 'Đang chờ ($count)';
  }

  @override
  String settingsWorkspaceMembersRemoveMessage(String name) {
    return 'Xóa $name khỏi không gian làm việc này?';
  }

  @override
  String get settingsWorkspaceMembersRemoveTitle => 'Xóa';

  @override
  String get settingsWorkspaceMembersSubtitle => 'Mời người mới, xem quyền truy cập và quản lý liên kết mời.';

  @override
  String get settingsWorkspaceMembersTitle => 'Thành viên';

  @override
  String get settingsWorkspaceNameHint => 'Tên không gian làm việc';

  @override
  String get settingsWorkspacePropertiesDescription => 'Cập nhật tên và ảnh đại diện của không gian làm việc.';

  @override
  String get settingsWorkspacePropertiesNameRequired => 'Tên không gian làm việc không được để trống';

  @override
  String get settingsWorkspacePropertiesNoAccess => 'Bạn cần quyền quản lý cài đặt không gian làm việc để chỉnh sửa.';

  @override
  String get settingsWorkspacePropertiesPermissionLoading => 'Đang kiểm tra quyền trong không gian làm việc...';

  @override
  String get settingsWorkspacePropertiesTitle => 'Thông tin không gian làm việc';

  @override
  String get settingsWorkspacePropertiesUpdated => 'Đã cập nhật thông tin không gian làm việc.';

  @override
  String get settingsWorkspaceRolesAccessDenied => 'Bạn cần quyền quản lý vai trò để dùng mục này.';

  @override
  String get settingsWorkspaceRolesCreate => 'Tạo vai trò';

  @override
  String get settingsWorkspaceRolesDefaultTitle => 'Quyền mặc định';

  @override
  String settingsWorkspaceRolesDeleteMessage(String name) {
    return 'Xóa $name?';
  }

  @override
  String get settingsWorkspaceRolesDeleteTitle => 'Xóa vai trò';

  @override
  String get settingsWorkspaceRolesEdit => 'Sửa vai trò';

  @override
  String get settingsWorkspaceRolesEmpty => 'Chưa có vai trò tùy chỉnh.';

  @override
  String get settingsWorkspaceRolesListTitle => 'Vai trò';

  @override
  String get settingsWorkspaceRolesMembersEmpty => 'Không có thành viên đang hoạt động.';

  @override
  String get settingsWorkspaceRolesMembersSection => 'Thành viên được gán';

  @override
  String get settingsWorkspaceRolesNameField => 'Tên';

  @override
  String get settingsWorkspaceRolesNamePlaceholder => 'Tên vai trò';

  @override
  String get settingsWorkspaceRolesNameRequired => 'Hãy nhập tên vai trò.';

  @override
  String settingsWorkspaceRolesPermissionCount(int count) {
    return 'Đã bật $count quyền';
  }

  @override
  String get settingsWorkspaceRolesPermissionsSection => 'Quyền';

  @override
  String get settingsWorkspaceRolesSave => 'Lưu';

  @override
  String get settingsWorkspaceRolesSaved => 'Đã lưu vai trò.';

  @override
  String get settingsWorkspaceRolesSubtitle => 'Quản lý quyền mặc định và các vai trò trong không gian làm việc.';

  @override
  String get settingsWorkspaceRolesTitle => 'Vai trò';

  @override
  String get settingsWorkspaceSecretsAccessDeniedDescription => 'Bạn cần quyền quản lý bí mật không gian làm việc trong không gian nội bộ để mở trang này.';

  @override
  String get settingsWorkspaceSecretsAccessDeniedTitle => 'Cần quyền truy cập';

  @override
  String get settingsWorkspaceSecretsActiveBackend => 'Backend đang dùng';

  @override
  String get settingsWorkspaceSecretsAdd => 'Thêm';

  @override
  String get settingsWorkspaceSecretsAutoExtractBlocked => 'Thiếu bí mật proxy';

  @override
  String get settingsWorkspaceSecretsAutoExtractDescription => 'Theo dõi việc tự động giải nén ZIP đã bật chưa và bí mật proxy đã sẵn sàng hay chưa.';

  @override
  String get settingsWorkspaceSecretsAutoExtractProxyToken => 'Token dùng chung';

  @override
  String get settingsWorkspaceSecretsAutoExtractProxyUrl => 'URL proxy';

  @override
  String get settingsWorkspaceSecretsAutoExtractSwitch => 'Công tắc';

  @override
  String get settingsWorkspaceSecretsAutoExtractTitle => 'Tự động giải nén';

  @override
  String get settingsWorkspaceSecretsConfigured => 'Đã cấu hình';

  @override
  String settingsWorkspaceSecretsCopyInto(String provider) {
    return 'Sao chép vào $provider';
  }

  @override
  String get settingsWorkspaceSecretsCreate => 'Tạo bí mật';

  @override
  String settingsWorkspaceSecretsDeleteMessage(String name) {
    return 'Xóa $name?';
  }

  @override
  String get settingsWorkspaceSecretsDeleteSuccess => 'Đã xóa bí mật.';

  @override
  String get settingsWorkspaceSecretsDeleteTitle => 'Xóa';

  @override
  String get settingsWorkspaceSecretsDriveAutoExtractProxyTokenDescription => 'Bearer token dùng chung để xác thực yêu cầu tới proxy giải nén ZIP.';

  @override
  String get settingsWorkspaceSecretsDriveAutoExtractProxyUrlDescription => 'URL HTTPS của proxy giải nén ZIP tự lưu trữ. Chỉ dùng khi bật tự động giải nén.';

  @override
  String get settingsWorkspaceSecretsDriveAutoExtractZipDescription => 'Bật tự động giải nén ZIP sau khi tải lên. Mặc định là tắt.';

  @override
  String get settingsWorkspaceSecretsDriveR2AccessKeyIdDescription => 'Access key ID của token Cloudflare R2 dùng bởi adapter Drive phía máy chủ.';

  @override
  String get settingsWorkspaceSecretsDriveR2BucketDescription => 'Tên bucket Cloudflare R2 dùng cho các đối tượng Drive khi nhà cung cấp là \"r2\".';

  @override
  String get settingsWorkspaceSecretsDriveR2EndpointDescription => 'Endpoint R2 tương thích S3, ví dụ https://<account-id>.r2.cloudflarestorage.com.';

  @override
  String get settingsWorkspaceSecretsDriveR2SecretAccessKeyDescription => 'Secret access key của token Cloudflare R2 dùng bởi adapter Drive phía máy chủ.';

  @override
  String get settingsWorkspaceSecretsDriveStorageProviderDescription => 'Chọn backend Drive cho không gian làm việc này. Dùng \"supabase\" cho đường dẫn hiện tại hoặc \"r2\" để chuyển Drive sang Cloudflare R2.';

  @override
  String get settingsWorkspaceSecretsEdit => 'Sửa';

  @override
  String get settingsWorkspaceSecretsEditorDescription => 'Cập nhật tên và giá trị bí mật được dùng trong không gian làm việc này.';

  @override
  String get settingsWorkspaceSecretsEmptyDescription => 'Tạo một bí mật mới hoặc thay đổi từ khóa tìm kiếm để xem mục phù hợp.';

  @override
  String get settingsWorkspaceSecretsEmptyTitle => 'Không tìm thấy bí mật';

  @override
  String get settingsWorkspaceSecretsInventory => 'Dung lượng';

  @override
  String get settingsWorkspaceSecretsListDescription => 'Tìm kiếm, sửa và xóa bí mật của không gian làm việc. Giá trị boolean có thể bật tắt trực tiếp.';

  @override
  String get settingsWorkspaceSecretsListTitle => 'Danh sách bí mật';

  @override
  String get settingsWorkspaceSecretsLoadError => 'Không thể tải bí mật của không gian làm việc.';

  @override
  String get settingsWorkspaceSecretsMigrating => 'Đang di chuyển...';

  @override
  String get settingsWorkspaceSecretsMigrationError => 'Không thể di chuyển lưu trữ của không gian làm việc.';

  @override
  String settingsWorkspaceSecretsMigrationSuccess(int filesCopied, String provider) {
    return 'Đã sao chép $filesCopied tệp vào $provider.';
  }

  @override
  String get settingsWorkspaceSecretsMissing => 'Thiếu';

  @override
  String get settingsWorkspaceSecretsMissingMessage => 'Hãy thêm các bí mật cần thiết trước khi chuyển luồng Drive sang đây.';

  @override
  String get settingsWorkspaceSecretsNameField => 'Tên';

  @override
  String get settingsWorkspaceSecretsNamePlaceholder => 'SECRET_NAME';

  @override
  String get settingsWorkspaceSecretsNameRequired => 'Hãy nhập tên bí mật.';

  @override
  String get settingsWorkspaceSecretsNoValue => 'Chưa có giá trị';

  @override
  String get settingsWorkspaceSecretsObjects => 'Đối tượng';

  @override
  String get settingsWorkspaceSecretsOptional => 'Tùy chọn';

  @override
  String settingsWorkspaceSecretsPageDescription(String workspaceName) {
    return 'Quản lý bí mật và lộ trình lưu trữ cho $workspaceName.';
  }

  @override
  String get settingsWorkspaceSecretsProviderR2Description => 'Backend tương thích S3 cho lưu trữ Drive bên ngoài.';

  @override
  String get settingsWorkspaceSecretsProviderR2Title => 'Cloudflare R2';

  @override
  String get settingsWorkspaceSecretsProviderSecrets => 'Bí mật nhà cung cấp';

  @override
  String get settingsWorkspaceSecretsProviderSecretsDescription => 'Chỉnh sửa các bí mật xác định nhà cung cấp lưu trữ Drive của không gian làm việc này.';

  @override
  String get settingsWorkspaceSecretsProviderSecretsTitle => 'Bí mật nhà cung cấp';

  @override
  String get settingsWorkspaceSecretsProviderSupabaseDescription => 'Backend lưu trữ Drive tích hợp sẵn hiện tại.';

  @override
  String get settingsWorkspaceSecretsProviderSupabaseTitle => 'Supabase';

  @override
  String get settingsWorkspaceSecretsProxySecretsDescription => 'Cấu hình các bí mật tùy chọn dùng cho proxy giải nén ZIP.';

  @override
  String get settingsWorkspaceSecretsProxySecretsTitle => 'Bí mật proxy ZIP';

  @override
  String get settingsWorkspaceSecretsReadyMessage => 'Backend này đã sẵn sàng nhận tệp Drive.';

  @override
  String get settingsWorkspaceSecretsRecommended => 'Khuyến nghị';

  @override
  String get settingsWorkspaceSecretsRequired => 'Bắt buộc';

  @override
  String get settingsWorkspaceSecretsRolloutDescription => 'Kiểm tra backend Drive hiện tại, xác nhận các bí mật nhà cung cấp cần thiết và di chuyển tệp giữa các backend khi cần.';

  @override
  String get settingsWorkspaceSecretsRolloutTitle => 'Lộ trình lưu trữ';

  @override
  String get settingsWorkspaceSecretsSave => 'Lưu bí mật';

  @override
  String get settingsWorkspaceSecretsSaveError => 'Không thể lưu bí mật.';

  @override
  String get settingsWorkspaceSecretsSaveSuccess => 'Đã lưu bí mật.';

  @override
  String get settingsWorkspaceSecretsSaving => 'Đang lưu...';

  @override
  String get settingsWorkspaceSecretsSearchPlaceholder => 'Tìm bí mật';

  @override
  String get settingsWorkspaceSecretsSelected => 'Đang chọn';

  @override
  String get settingsWorkspaceSecretsStateDisabled => 'Đã tắt';

  @override
  String get settingsWorkspaceSecretsStateEnabled => 'Đã bật';

  @override
  String get settingsWorkspaceSecretsStateMissing => 'Thiếu';

  @override
  String get settingsWorkspaceSecretsStatePresent => 'Đã có';

  @override
  String get settingsWorkspaceSecretsSubtitle => 'Quản lý bí mật của không gian làm việc và lộ trình lưu trữ.';

  @override
  String get settingsWorkspaceSecretsTitle => 'Bí mật';

  @override
  String get settingsWorkspaceSecretsTotalSecrets => 'Tất cả bí mật';

  @override
  String get settingsWorkspaceSecretsUnavailable => 'Không khả dụng';

  @override
  String get settingsWorkspaceSecretsValueField => 'Giá trị';

  @override
  String get settingsWorkspaceSecretsValueKeepPlaceholder => 'Để trống để giữ giá trị đã lưu';

  @override
  String get settingsWorkspaceSecretsValuePlaceholder => 'Giá trị bí mật';

  @override
  String get settingsWorkspaceSecretsValueRequired => 'Hãy nhập giá trị bí mật.';

  @override
  String get settingsWorkspaceSecretsVisibleSecrets => 'Đang hiển thị';

  @override
  String get settingsWorkspaceSecretsWorkspaceRequiredDescription => 'Hãy chọn một không gian làm việc trước khi mở trang quản lý bí mật.';

  @override
  String get settingsWorkspaceSecretsWorkspaceRequiredTitle => 'Cần chọn không gian làm việc';

  @override
  String get settingsWorkspaceSecretsZipAutomation => 'Tự động giải nén ZIP';

  @override
  String get settingsWorkspaceSectionDescription => 'Xem ngữ cảnh hiện tại và chuyển khi cần.';

  @override
  String get settingsWorkspaceSectionManageTitle => 'Thiết lập không gian làm việc';

  @override
  String get settingsWorkspaceSectionTitle => 'Không gian làm việc';

  @override
  String get settingsWorkspaceTimezone => 'Múi giờ không gian làm việc';

  @override
  String get signUpAlreadyHaveAccountPrompt => 'Đã có tài khoản?';

  @override
  String get signUpBackToLogin => 'Quay lại đăng nhập';

  @override
  String get signUpButton => 'Tạo tài khoản';

  @override
  String get signUpConfirmPassword => 'Xác nhận mật khẩu';

  @override
  String get signUpPasswordLowercase => 'Mật khẩu phải chứa chữ thường';

  @override
  String get signUpPasswordMinLength => 'Mật khẩu phải có ít nhất 8 ký tự';

  @override
  String get signUpPasswordMismatch => 'Mật khẩu không khớp';

  @override
  String get signUpPasswordNumber => 'Mật khẩu phải chứa số';

  @override
  String get signUpPasswordUppercase => 'Mật khẩu phải chứa chữ hoa';

  @override
  String get signUpSignIn => 'Đăng nhập';

  @override
  String get signUpSubtitle => 'Chọn một phương thức để tiếp tục.';

  @override
  String get signUpSuccessMessage => 'Chúng tôi đã gửi liên kết xác nhận đến email của bạn. Vui lòng xác minh để tiếp tục.';

  @override
  String get signUpSuccessTitle => 'Kiểm tra email';

  @override
  String get signUpTitle => 'Tạo tài khoản';

  @override
  String get sort => 'Sắp xếp';

  @override
  String get sortBy => 'Sắp xếp theo';

  @override
  String get storefrontAnalytics => 'Bật phân tích cửa hàng';

  @override
  String get storefrontCheckoutMode => 'Thanh toán';

  @override
  String get storefrontCompareAtPrice => 'Giá so sánh';

  @override
  String get storefrontCorners => 'Kiểu bo góc';

  @override
  String get storefrontCreate => 'Cửa hàng mới';

  @override
  String get storefrontCurrency => 'Tiền tệ';

  @override
  String get storefrontDelete => 'Xóa cửa hàng';

  @override
  String get storefrontDeleteConfirm => 'Xóa cửa hàng này cùng toàn bộ sản phẩm đăng bán? Thao tác này không thể hoàn tác.';

  @override
  String get storefrontDeleted => 'Đã xóa cửa hàng.';

  @override
  String get storefrontDescription => 'Mô tả';

  @override
  String get storefrontEdit => 'Sửa cửa hàng';

  @override
  String get storefrontEditorSubtitle => 'Thiết lập nhận diện, thanh toán, quyền xem và giao diện của cửa hàng.';

  @override
  String get storefrontEmptyBody => 'Biến tồn kho thành danh mục thân thiện với di động và đăng khi bạn sẵn sàng.';

  @override
  String get storefrontEmptyTitle => 'Tạo cửa hàng đầu tiên';

  @override
  String get storefrontInventoryBadges => 'Hiện tình trạng tồn kho';

  @override
  String get storefrontLayout => 'Bố cục sản phẩm';

  @override
  String storefrontListingCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count sản phẩm',
      one: '1 sản phẩm',
    );
    return '$_temp0';
  }

  @override
  String get storefrontListingCreate => 'Thêm sản phẩm';

  @override
  String get storefrontListingDelete => 'Xóa sản phẩm';

  @override
  String get storefrontListingDeleteConfirm => 'Gỡ sản phẩm này khỏi cửa hàng? Sản phẩm trong Tồn kho sẽ không bị xóa.';

  @override
  String get storefrontListingDeleted => 'Đã xóa sản phẩm đăng bán.';

  @override
  String get storefrontListingEdit => 'Sửa sản phẩm';

  @override
  String get storefrontListingEditorSubtitle => 'Chọn sản phẩm còn hàng và thiết lập cách hiển thị trong cửa hàng.';

  @override
  String get storefrontListingSaved => 'Đã lưu sản phẩm đăng bán.';

  @override
  String get storefrontListingTitle => 'Tên sản phẩm đăng bán';

  @override
  String get storefrontListingValidationError => 'Hãy chọn sản phẩm còn hàng và nhập tên, giá cùng giới hạn đơn hàng hợp lệ.';

  @override
  String get storefrontListings => 'Sản phẩm đăng bán';

  @override
  String get storefrontListingsEmptyBody => 'Thêm sản phẩm từ Tồn kho để cửa hàng sẵn sàng phục vụ khách hàng.';

  @override
  String get storefrontListingsEmptyTitle => 'Chưa có sản phẩm đăng bán';

  @override
  String get storefrontMaxPerOrder => 'Tối đa mỗi đơn';

  @override
  String get storefrontName => 'Tên cửa hàng';

  @override
  String get storefrontPreview => 'Xem trước';

  @override
  String get storefrontPrice => 'Giá';

  @override
  String get storefrontProduct => 'Sản phẩm';

  @override
  String get storefrontProductsRequired => 'Hãy tạo sản phẩm có tồn kho trước khi thêm sản phẩm vào cửa hàng.';

  @override
  String get storefrontPublished => 'Đã đăng';

  @override
  String get storefrontSaved => 'Đã lưu cửa hàng.';

  @override
  String get storefrontSearch => 'Tìm cửa hàng';

  @override
  String get storefrontSlug => 'Địa chỉ công khai';

  @override
  String get storefrontStatus => 'Trạng thái';

  @override
  String get storefrontStatusAll => 'Tất cả';

  @override
  String get storefrontStatusArchived => 'Đã lưu trữ';

  @override
  String get storefrontStatusDraft => 'Bản nháp';

  @override
  String get storefrontStatusPaused => 'Tạm dừng';

  @override
  String get storefrontStatusPublished => 'Đã đăng';

  @override
  String get storefrontStockRow => 'Kho và đơn vị';

  @override
  String get storefrontStores => 'Cửa hàng';

  @override
  String get storefrontSubtitle => 'Đăng sản phẩm, kiểm soát tồn kho và quản lý mọi cửa hàng dành cho khách hàng.';

  @override
  String get storefrontSurface => 'Kiểu bề mặt';

  @override
  String get storefrontTheme => 'Chủ đề';

  @override
  String get storefrontTitle => 'Cửa hàng';

  @override
  String get storefrontValidationError => 'Hãy nhập tên cửa hàng, địa chỉ công khai hợp lệ và mã tiền tệ ba chữ cái.';

  @override
  String get storefrontVisibility => 'Quyền xem';

  @override
  String get storefrontVisibilityPrivate => 'Riêng tư';

  @override
  String get storefrontVisibilityPublic => 'Công khai';

  @override
  String get taskBoardDetailAddBlockedByTask => 'Thêm công việc chặn';

  @override
  String get taskBoardDetailAddBlockingTask => 'Thêm công việc bị chặn';

  @override
  String get taskBoardDetailAddChildTask => 'Thêm công việc con';

  @override
  String get taskBoardDetailAddNewList => 'Thêm danh sách mới';

  @override
  String get taskBoardDetailAddParentTask => 'Thêm công việc cha';

  @override
  String get taskBoardDetailAddRelatedTask => 'Thêm công việc liên quan';

  @override
  String get taskBoardDetailApplyFilters => 'Áp dụng bộ lọc';

  @override
  String get taskBoardDetailBlockedBy => 'Bị chặn bởi';

  @override
  String get taskBoardDetailBlocking => 'Đang chặn';

  @override
  String get taskBoardDetailBoardActions => 'Thao tác bảng';

  @override
  String get taskBoardDetailBoardRenamed => 'Đã đổi tên bảng.';

  @override
  String get taskBoardDetailBulkActions => 'Thao tác hàng loạt';

  @override
  String taskBoardDetailBulkAllSuccess(int count) {
    return 'Đã cập nhật $count công việc.';
  }

  @override
  String get taskBoardDetailBulkClearAssignees => 'Xóa tất cả người được giao';

  @override
  String get taskBoardDetailBulkClearLabels => 'Xóa tất cả nhãn';

  @override
  String get taskBoardDetailBulkClearProjects => 'Xóa tất cả dự án';

  @override
  String get taskBoardDetailBulkMarkClosed => 'Đánh dấu đã đóng';

  @override
  String get taskBoardDetailBulkMarkDone => 'Đánh dấu hoàn thành';

  @override
  String get taskBoardDetailBulkMoveToBoard => 'Chuyển sang bảng khác';

  @override
  String taskBoardDetailBulkPartialSuccess(int success, int failed) {
    return 'Đã cập nhật $success công việc, $failed thất bại.';
  }

  @override
  String get taskBoardDetailCannotCreateMoreClosedLists => 'Mỗi bảng chỉ được phép có một danh sách đã đóng.';

  @override
  String get taskBoardDetailCannotMoveToClosedStatus => 'Không thể di chuyển danh sách đến hoặc khỏi trạng thái đã đóng';

  @override
  String get taskBoardDetailChangePriority => 'Đổi độ ưu tiên';

  @override
  String get taskBoardDetailChildTasks => 'Công việc con';

  @override
  String get taskBoardDetailClearFilters => 'Xóa bộ lọc';

  @override
  String get taskBoardDetailClosedListCapacityHint => 'Tối đa 1 danh sách đã đóng';

  @override
  String get taskBoardDetailCollapseList => 'Thu gọn danh sách';

  @override
  String get taskBoardDetailColorBlue => 'Xanh dương';

  @override
  String get taskBoardDetailColorCyan => 'Lục lam';

  @override
  String get taskBoardDetailColorGray => 'Xám';

  @override
  String get taskBoardDetailColorGreen => 'Xanh lá';

  @override
  String get taskBoardDetailColorIndigo => 'Chàm';

  @override
  String get taskBoardDetailColorLabel => 'Màu sắc';

  @override
  String get taskBoardDetailColorOrange => 'Cam';

  @override
  String get taskBoardDetailColorPink => 'Hồng';

  @override
  String get taskBoardDetailColorPurple => 'Tím';

  @override
  String get taskBoardDetailColorRed => 'Đỏ';

  @override
  String get taskBoardDetailColorYellow => 'Vàng';

  @override
  String get taskBoardDetailCompleteTask => 'Hoàn thành';

  @override
  String get taskBoardDetailCreateList => 'Tạo danh sách';

  @override
  String get taskBoardDetailCreateTask => 'Tạo công việc';

  @override
  String get taskBoardListEmptyTitle => 'Chưa có gì ở đây';

  @override
  String get taskBoardListGroupNoDate => 'Không có ngày';

  @override
  String get taskBoardListGroupOverdue => 'Quá hạn';

  @override
  String get taskBoardListGroupUpcoming => 'Sắp tới';

  @override
  String taskBoardDetailDaysAgo(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count ngày trước',
      one: '$count ngày trước',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardDetailDefaultHiddenListsDescription => 'Chế độ danh sách ẩn các danh sách Tài liệu cho đến khi bạn chọn bộ lọc danh sách hoặc trạng thái.';

  @override
  String get taskBoardDetailDefaultHiddenListsOverrideDescription => 'Bộ lọc danh sách hoặc trạng thái của bạn đang bỏ qua mặc định ẩn Tài liệu.';

  @override
  String get taskBoardDetailDefaultHiddenListsOverrideTitle => 'Danh sách ẩn mặc định đang hiển thị';

  @override
  String get taskBoardDetailDefaultHiddenListsTitle => 'Ẩn mặc định';

  @override
  String get taskBoardDetailDeleteForever => 'Xóa vĩnh viễn';

  @override
  String get taskBoardDetailDeleteList => 'Xóa danh sách';

  @override
  String get taskBoardDetailDeleteListDescription => 'Bạn có chắc chắn muốn xóa danh sách này không? Tất cả công việc trong danh sách này cũng sẽ bị xóa. Hành động này không thể hoàn tác.';

  @override
  String get taskBoardDetailDeleteListTitle => 'Xóa danh sách?';

  @override
  String get taskBoardDetailDeleteTask => 'Xóa công việc';

  @override
  String get taskBoardDetailDeleteTaskDescription => 'Di chuyển công việc này vào thùng rác?';

  @override
  String get taskBoardDetailDeleteTaskForever => 'Xóa vĩnh viễn công việc';

  @override
  String get taskBoardDetailDeleteTaskForeverDescription => 'Xóa vĩnh viễn công việc này khỏi thùng rác? Hành động này không thể hoàn tác.';

  @override
  String get taskBoardDetailDeleteTaskTitle => 'Xóa công việc?';

  @override
  String taskBoardDetailDeleteTasks(int count) {
    return 'Xóa ($count)';
  }

  @override
  String taskBoardDetailDeletedAgo(String time) {
    return 'Đã xóa $time';
  }

  @override
  String taskBoardDetailDeletedTasksCount(int count) {
    return '$count công việc đã xóa';
  }

  @override
  String taskBoardDetailDueAt(String date) {
    return 'Hạn $date';
  }

  @override
  String get taskBoardDetailDueDateUpdated => 'Đã cập nhật hạn chót.';

  @override
  String get taskBoardDetailEditList => 'Chỉnh sửa danh sách';

  @override
  String get taskBoardDetailEditTask => 'Chỉnh sửa công việc';

  @override
  String get taskBoardDetailEditorDetailsTab => 'Chi tiết';

  @override
  String get taskBoardDetailEditorRelationshipsTab => 'Quan hệ';

  @override
  String get taskBoardDetailEnterBulkSelect => 'Chọn công việc';

  @override
  String get taskBoardDetailExitBulkSelect => 'Bỏ chọn';

  @override
  String get taskBoardDetailExpandList => 'Mở rộng danh sách';

  @override
  String get taskBoardDetailFilterAssignees => 'Người được giao';

  @override
  String get taskBoardDetailFilterLabels => 'Nhãn';

  @override
  String get taskBoardDetailFilterLists => 'Danh sách';

  @override
  String get taskBoardDetailFilterProjects => 'Dự án';

  @override
  String get taskBoardDetailFilterUndated => 'Chưa có ngày';

  @override
  String get taskBoardDetailFilterStatuses => 'Trạng thái';

  @override
  String get taskBoardDetailFilters => 'Bộ lọc';

  @override
  String get taskBoardDetailFiltersActive => 'Bộ lọc đang bật';

  @override
  String get taskBoardDetailFocusReplaceConfirm => 'Dừng và bắt đầu';

  @override
  String get taskBoardDetailFocusReplaceMessage => 'Một bộ bấm giờ đang chạy. Bắt đầu tập trung sẽ dừng nó và bắt đầu một phiên mới cho công việc này.';

  @override
  String get taskBoardDetailFocusReplacePausedMessage => 'Một bộ bấm giờ đang tạm dừng. Bắt đầu tập trung sẽ kết thúc nó và bắt đầu một phiên mới cho công việc này.';

  @override
  String get taskBoardDetailFocusReplacePausedTitle => 'Kết thúc bộ bấm giờ đang tạm dừng?';

  @override
  String get taskBoardDetailFocusReplaceTitle => 'Dừng bộ bấm giờ đang chạy?';

  @override
  String get taskBoardDetailFocusStartFailedPausedEnded => 'Không thể bắt đầu tập trung và bộ bấm giờ đang tạm dừng đã kết thúc. Mở bộ bấm giờ để tiếp tục.';

  @override
  String get taskBoardDetailFocusStartFailedRestored => 'Không thể bắt đầu tập trung. Bộ bấm giờ đang tạm dừng đã được giữ nguyên.';

  @override
  String get taskBoardDetailFocusStartFailedRunning => 'Không thể bắt đầu tập trung. Bộ bấm giờ trước đó đang chạy lại.';

  @override
  String get taskBoardDetailFocusStartFailedUnknown => 'Không thể bắt đầu tập trung và không xác nhận được trạng thái của bộ bấm giờ trước đó. Mở bộ bấm giờ để kiểm tra.';

  @override
  String get taskBoardDetailFocusStarted => 'Đã bắt đầu bấm giờ cho công việc này.';

  @override
  String taskBoardDetailFromList(String list) {
    return 'từ: $list';
  }

  @override
  String taskBoardDetailInDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'trong $count ngày',
      one: 'trong $count ngày',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardDetailInformation => 'Thông tin';

  @override
  String get taskBoardDetailInvalidDateRange => 'Ngày kết thúc phải cùng hoặc sau ngày bắt đầu';

  @override
  String get taskBoardDetailKanbanView => 'Kanban';

  @override
  String get taskBoardDetailListActions => 'Thao tác danh sách';

  @override
  String get taskBoardDetailListCreated => 'Đã tạo danh sách.';

  @override
  String get taskBoardDetailListDeleted => 'Đã xóa danh sách.';

  @override
  String get taskBoardDetailListNameLabel => 'Tên danh sách';

  @override
  String get taskBoardDetailListRenamed => 'Đã đổi tên danh sách.';

  @override
  String get taskBoardDetailListUpdated => 'Đã cập nhật danh sách.';

  @override
  String get taskBoardDetailListView => 'Danh sách';

  @override
  String get taskBoardDetailListsReordered => 'Đã sắp xếp lại danh sách.';

  @override
  String get taskBoardDetailLoadError => 'Không thể tải chi tiết bảng lúc này';

  @override
  String get taskBoardDetailManageBoardLayout => 'Quản lý bố cục bảng';

  @override
  String get taskBoardDetailManageBoardLayoutDescription => 'Quản lý các cột theo trạng thái và sắp xếp lại danh sách trong từng trạng thái.';

  @override
  String get taskBoardDetailMarkNotStarted => 'Chuyển về Chưa bắt đầu';

  @override
  String get taskBoardDetailMove => 'Di chuyển';

  @override
  String get taskBoardDetailMoveListDown => 'Di chuyển danh sách xuống';

  @override
  String get taskBoardDetailMoveListToStatus => 'Di chuyển danh sách sang trạng thái';

  @override
  String get taskBoardDetailMoveListUp => 'Di chuyển danh sách lên';

  @override
  String get taskBoardDetailMoveTask => 'Di chuyển công việc';

  @override
  String taskBoardDetailMovedToStatus(String status) {
    return 'Đã chuyển sang $status';
  }

  @override
  String taskBoardDetailNProjects(int count) {
    return '$count dự án';
  }

  @override
  String get taskBoardDetailNameRequired => 'Tên là bắt buộc';

  @override
  String get taskBoardDetailNextWeek => 'tuần sau';

  @override
  String get taskBoardDetailNoAvailableRelationshipTasks => 'Không có công việc khả dụng cho quan hệ này.';

  @override
  String get taskBoardDetailNoDate => 'Chưa đặt ngày';

  @override
  String get taskBoardDetailNoFilterOptions => 'Không có tùy chọn';

  @override
  String get taskBoardDetailNoListsDescription => 'Tạo danh sách để bắt đầu sắp xếp công việc trong bảng này.';

  @override
  String get taskBoardDetailNoListsInStatus => 'Không có danh sách nào trong trạng thái này';

  @override
  String get taskBoardDetailNoListsTitle => 'Chưa có danh sách';

  @override
  String get taskBoardDetailNoMatchingTasks => 'Không có công việc nào khớp với từ khóa tìm kiếm.';

  @override
  String get taskBoardDetailNoMoveTargets => 'Không có danh sách khác để di chuyển công việc này.';

  @override
  String get taskBoardDetailNoTasksInList => 'Danh sách này chưa có công việc';

  @override
  String get taskBoardDetailNoTasksSelected => 'Chưa chọn công việc nào';

  @override
  String get taskBoardDetailNone => 'Không có';

  @override
  String get taskBoardDetailOpenFullDetails => 'Mở chi tiết đầy đủ';

  @override
  String get taskBoardDetailOpenRelatedTask => 'Mở công việc liên quan';

  @override
  String get taskBoardDetailOpenTimer => 'Mở bộ bấm giờ';

  @override
  String get taskBoardDetailOverdue => 'Quá hạn';

  @override
  String get taskBoardDetailParentTask => 'Công việc cha';

  @override
  String taskBoardDetailPoints(int count) {
    return '$count điểm';
  }

  @override
  String get taskBoardDetailPriority => 'Độ ưu tiên';

  @override
  String get taskBoardDetailPriorityNone => 'Không ưu tiên';

  @override
  String get taskBoardDetailPriorityUpdated => 'Đã cập nhật độ ưu tiên.';

  @override
  String get taskBoardDetailProperties => 'Thuộc tính';

  @override
  String get taskBoardDetailRecycleBin => 'Thùng rác';

  @override
  String get taskBoardDetailRecycleBinDescription => 'Các công việc đã xóa từ bảng này. Chọn công việc để khôi phục hoặc xóa vĩnh viễn.';

  @override
  String get taskBoardDetailRecycleBinEmpty => 'Không có công việc đã xóa';

  @override
  String get taskBoardDetailRecycleBinEmptyHint => 'Công việc đã xóa sẽ xuất hiện ở đây.';

  @override
  String get taskBoardDetailRefresh => 'Làm mới bảng';

  @override
  String get taskBoardDetailRelatedTasks => 'Công việc liên quan';

  @override
  String get taskBoardDetailRelationshipAdded => 'Đã thêm quan hệ.';

  @override
  String get taskBoardDetailRelationshipRemoved => 'Đã xóa quan hệ.';

  @override
  String get taskBoardDetailRemoveDueDate => 'Xóa ngày hết hạn';

  @override
  String get taskBoardDetailRemoveRelationship => 'Xóa quan hệ';

  @override
  String get taskBoardDetailRenameBoard => 'Đổi tên bảng';

  @override
  String get taskBoardDetailRenameList => 'Đổi tên danh sách';

  @override
  String get taskBoardDetailReopenTask => 'Mở lại';

  @override
  String taskBoardDetailRestoreTasks(int count) {
    return 'Khôi phục ($count)';
  }

  @override
  String get taskBoardDetailScheduleTask => 'Lên lịch';

  @override
  String get taskBoardDetailSearchDone => 'Xong';

  @override
  String get taskBoardDetailSearchPlaceholder => 'Tìm kiếm công việc';

  @override
  String get taskBoardDetailSearchTasks => 'Tìm kiếm công việc';

  @override
  String get taskBoardDetailSearchTitle => 'Tìm kiếm công việc';

  @override
  String get taskBoardDetailSelectAllFiltered => 'Chọn hiển thị';

  @override
  String get taskBoardDetailSelectAllTasks => 'Chọn tất cả công việc';

  @override
  String get taskBoardDetailSelectTask => 'Chọn công việc';

  @override
  String taskBoardDetailSelectedCount(int selected, int total) {
    return 'Đã chọn $selected/$total';
  }

  @override
  String get taskBoardDetailSetCustomDate => 'Đặt ngày tùy chỉnh';

  @override
  String get taskBoardDetailSetDueDate => 'Đặt ngày hết hạn';

  @override
  String get taskBoardDetailSetEstimation => 'Đặt điểm ước lượng';

  @override
  String get taskBoardDetailStartFocus => 'Bắt đầu tập trung';

  @override
  String taskBoardDetailStartsAt(String date) {
    return 'Bắt đầu $date';
  }

  @override
  String get taskBoardDetailStatusActive => 'Đang thực hiện';

  @override
  String get taskBoardDetailStatusCategoryLabel => 'Nhóm trạng thái';

  @override
  String get taskBoardDetailStatusClosed => 'Đã đóng';

  @override
  String get taskBoardDetailStatusDocuments => 'Tài liệu';

  @override
  String get taskBoardDetailStatusDone => 'Hoàn thành';

  @override
  String get taskBoardDetailStatusNotStarted => 'Chưa bắt đầu';

  @override
  String get taskBoardDetailStatusReview => 'Chờ duyệt';

  @override
  String get taskBoardDetailTaskActions => 'Thao tác công việc';

  @override
  String taskBoardDetailTaskAssigneeCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count người được giao',
      one: '$count người được giao',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardDetailTaskAssignees => 'Người được giao';

  @override
  String get taskBoardDetailTaskCreated => 'Đã tạo công việc.';

  @override
  String get taskBoardDetailTaskDates => 'Ngày';

  @override
  String get taskBoardDetailTaskDeleted => 'Đã xóa công việc.';

  @override
  String get taskBoardDetailTaskDeletedForever => 'Đã xóa vĩnh viễn công việc.';

  @override
  String get taskBoardDetailTaskDescriptionComingSoon => 'Tính năng chỉnh sửa mô tả sẽ sớm có trên mobile.';

  @override
  String get taskBoardDetailTaskDescriptionDone => 'Xong';

  @override
  String get taskBoardDetailTaskDescriptionHint => 'Thêm mô tả';

  @override
  String get taskBoardDetailTaskDescriptionImageSourceCamera => 'Máy ảnh';

  @override
  String get taskBoardDetailTaskDescriptionImageSourceGallery => 'Thư viện';

  @override
  String get taskBoardDetailTaskDescriptionImageSourceTitle => 'Thêm hình ảnh';

  @override
  String get taskBoardDetailTaskDescriptionLabel => 'Mô tả';

  @override
  String get taskBoardDetailTaskDescriptionPersonalOnly => 'Tính năng chỉnh sửa mô tả hiện chỉ khả dụng trong không gian làm việc cá nhân.';

  @override
  String get taskBoardDetailTaskDescriptionTableAddColumn => 'Thêm cột';

  @override
  String get taskBoardDetailTaskDescriptionTableAddRow => 'Thêm hàng';

  @override
  String get taskBoardDetailTaskDescriptionTableRemoveColumn => 'Xóa cột';

  @override
  String get taskBoardDetailTaskDescriptionTableRemoveRow => 'Xóa hàng';

  @override
  String get taskBoardDetailTaskDescriptionToolbarBlockquote => 'Trích dẫn';

  @override
  String get taskBoardDetailTaskDescriptionToolbarBold => 'In đậm';

  @override
  String get taskBoardDetailTaskDescriptionToolbarBulletList => 'Danh sách chấm tròn';

  @override
  String get taskBoardDetailTaskDescriptionToolbarCodeBlock => 'Khối mã';

  @override
  String get taskBoardDetailTaskDescriptionToolbarHeading1 => 'Tiêu đề 1';

  @override
  String get taskBoardDetailTaskDescriptionToolbarHeading2 => 'Tiêu đề 2';

  @override
  String get taskBoardDetailTaskDescriptionToolbarHeading3 => 'Tiêu đề 3';

  @override
  String get taskBoardDetailTaskDescriptionToolbarHighlight => 'Tô sáng';

  @override
  String get taskBoardDetailTaskDescriptionToolbarInlineCode => 'Mã nội tuyến';

  @override
  String get taskBoardDetailTaskDescriptionToolbarInsertImage => 'Chèn hình ảnh';

  @override
  String get taskBoardDetailTaskDescriptionToolbarItalic => 'In nghiêng';

  @override
  String get taskBoardDetailTaskDescriptionToolbarOrderedList => 'Danh sách đánh số';

  @override
  String get taskBoardDetailTaskDescriptionToolbarStrikethrough => 'Gạch ngang';

  @override
  String get taskBoardDetailTaskDescriptionToolbarSubscript => 'Chỉ số dưới';

  @override
  String get taskBoardDetailTaskDescriptionToolbarSuperscript => 'Chỉ số trên';

  @override
  String get taskBoardDetailTaskDescriptionToolbarTaskList => 'Danh sách công việc';

  @override
  String get taskBoardDetailTaskDescriptionToolbarUnderline => 'Gạch dưới';

  @override
  String get taskBoardDetailTaskEditDescription => 'Chỉnh sửa mô tả';

  @override
  String get taskBoardDetailTaskEndDate => 'Ngày kết thúc';

  @override
  String get taskBoardDetailTaskEstimation => 'Ước lượng';

  @override
  String get taskBoardDetailTaskEstimationNone => 'Chưa ước lượng';

  @override
  String get taskBoardDetailTaskLabels => 'Nhãn';

  @override
  String get taskBoardDetailTaskList => 'Danh sách';

  @override
  String get taskBoardDetailTaskListLabel => 'Danh sách';

  @override
  String get taskBoardDetailTaskListSelect => 'Chọn danh sách';

  @override
  String get taskBoardDetailTaskMoved => 'Đã di chuyển công việc.';

  @override
  String get taskBoardDetailTaskNoDescription => 'Chưa có mô tả';

  @override
  String get taskBoardDetailTaskProjects => 'Dự án';

  @override
  String get taskBoardDetailTaskRestored => 'Đã khôi phục công việc.';

  @override
  String get taskBoardDetailTaskSaved => 'Đã cập nhật công việc.';

  @override
  String get taskBoardDetailTaskSelectAssignees => 'Chọn người được giao';

  @override
  String get taskBoardDetailTaskSelectLabels => 'Chọn nhãn';

  @override
  String get taskBoardDetailTaskSelectProjects => 'Chọn dự án';

  @override
  String get taskBoardDetailTaskStartDate => 'Ngày bắt đầu';

  @override
  String get taskBoardDetailTaskTitleHint => 'Công việc chưa đặt tên';

  @override
  String get taskBoardDetailTaskTitleLabel => 'Tiêu đề';

  @override
  String get taskBoardDetailTaskTitleRequired => 'Tiêu đề công việc là bắt buộc';

  @override
  String get taskBoardDetailThisWeek => 'tuần này';

  @override
  String get taskBoardDetailTimelineView => 'Dòng thời gian';

  @override
  String get taskBoardDetailToday => 'hôm nay';

  @override
  String get taskBoardDetailTomorrow => 'ngày mai';

  @override
  String get taskBoardDetailUnableToOpenLinkedTask => 'Không thể mở công việc liên kết từ đây.';

  @override
  String get taskBoardDetailUntitledBoard => 'Bảng chưa đặt tên';

  @override
  String get taskBoardDetailUntitledList => 'Danh sách chưa đặt tên';

  @override
  String get taskBoardDetailUntitledTask => 'Công việc chưa đặt tên';

  @override
  String get taskBoardActiveFiltersActiveOnly => 'Chỉ công việc đang làm';

  @override
  String get taskBoardViewSettingsTitle => 'Hiển thị';

  @override
  String get taskBoardViewSettingsShowCompleted => 'Hiện việc đã xong và đã đóng';

  @override
  String get taskBoardViewSettingsShowCompletedDescription => 'Bao gồm danh sách đã xong, đã đóng và công việc đã hoàn thành trong chế độ danh sách.';

  @override
  String get taskBoardViewSettingsHideEmptyLists => 'Ẩn danh sách trống';

  @override
  String get taskBoardViewSettingsHideEmptyListsDescription => 'Ẩn các cột Kanban không có công việc.';

  @override
  String get taskBoardViewSettingsCompactCards => 'Thẻ gọn';

  @override
  String get taskBoardViewSettingsCompactCardsDescription => 'Chỉ hiện tiêu đề công việc trong chế độ danh sách.';

  @override
  String get taskBoardDetailYesterday => 'hôm qua';

  @override
  String get taskBoardsAccessDeniedDescription => 'Bạn cần quyền quản lý dự án trong không gian làm việc này để quản lý bảng công việc.';

  @override
  String get taskBoardsAccessDeniedTitle => 'Quyền truy cập bị hạn chế';

  @override
  String get taskBoardsArchive => 'Lưu trữ bảng';

  @override
  String get taskBoardsArchived => 'Đã lưu trữ bảng.';

  @override
  String get taskBoardsCreate => 'Tạo bảng';

  @override
  String get taskBoardsCreated => 'Đã tạo bảng.';

  @override
  String get taskBoardsCreatedAt => 'Đã tạo';

  @override
  String get taskBoardsDelete => 'Xóa bảng';

  @override
  String get taskBoardsDeleteConfirm => 'Chuyển bảng này vào mục đã xóa gần đây?';

  @override
  String get taskBoardsDeleteForever => 'Xóa vĩnh viễn';

  @override
  String get taskBoardsDeleteForeverConfirm => 'Xóa vĩnh viễn bảng này? Hành động này không thể hoàn tác.';

  @override
  String get taskBoardsDeleted => 'Đã chuyển bảng vào đã xóa gần đây.';

  @override
  String get taskBoardsDeletedForever => 'Đã xóa bảng vĩnh viễn.';

  @override
  String get taskBoardsDuplicate => 'Nhân bản bảng';

  @override
  String get taskBoardsDuplicated => 'Đã nhân bản bảng.';

  @override
  String get taskBoardsEdit => 'Sửa bảng';

  @override
  String get taskBoardsEmptyArchivedDescription => 'Các bảng đã lưu trữ sẽ hiển thị tại đây.';

  @override
  String get taskBoardsEmptyArchivedTitle => 'Không có bảng đã lưu trữ';

  @override
  String get taskBoardsEmptyDeletedDescription => 'Các bảng đã xóa sẽ xuất hiện ở đây trước khi bị xóa vĩnh viễn.';

  @override
  String get taskBoardsEmptyDeletedTitle => 'Không có bảng đã xóa gần đây';

  @override
  String get taskBoardsEmptyDescription => 'Tạo bảng đầu tiên để sắp xếp công việc.';

  @override
  String get taskBoardsEmptyTitle => 'Chưa có bảng nào';

  @override
  String get taskBoardsFilterActive => 'Đang hoạt động';

  @override
  String get taskBoardsFilterAll => 'Tất cả';

  @override
  String get taskBoardsFilterArchived => 'Đã lưu trữ';

  @override
  String get taskBoardsFilterRecentlyDeleted => 'Đã xóa gần đây';

  @override
  String get taskBoardsIconLabel => 'Biểu tượng bảng';

  @override
  String get taskBoardsIconPickerEmpty => 'Không tìm thấy biểu tượng';

  @override
  String get taskBoardsIconPickerSearch => 'Tìm biểu tượng';

  @override
  String get taskBoardsIconPickerTitle => 'Chọn biểu tượng bảng';

  @override
  String get taskBoardsIconPlaceholder => 'Chọn biểu tượng';

  @override
  String taskBoardsListsCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count danh sách',
      one: '$count danh sách',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardsLoadError => 'Không thể tải bảng lúc này';

  @override
  String get taskBoardsNameLabel => 'Tên bảng';

  @override
  String get taskBoardsNamePlaceholder => 'Bảng chưa đặt tên';

  @override
  String get taskBoardsNameRequired => 'Tên bảng là bắt buộc';

  @override
  String taskBoardsPageInfo(int current, int total) {
    return 'Trang $current / $total';
  }

  @override
  String get taskBoardsPageSize => 'Kích thước trang';

  @override
  String taskBoardsPageSizeOption(int count) {
    return '$count mục';
  }

  @override
  String get taskBoardsRecentlyDeleted => 'Đã xóa gần đây';

  @override
  String get taskBoardsRestore => 'Khôi phục bảng';

  @override
  String get taskBoardsRestored => 'Đã khôi phục bảng.';

  @override
  String taskBoardsTasksCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count công việc',
      one: '$count công việc',
    );
    return '$_temp0';
  }

  @override
  String get taskBoardsTitle => 'Bảng';

  @override
  String get taskBoardsUnarchive => 'Bỏ lưu trữ bảng';

  @override
  String get taskBoardsUnarchived => 'Đã bỏ lưu trữ bảng.';

  @override
  String get taskBoardsUpdated => 'Đã cập nhật bảng.';

  @override
  String get taskDescriptionImageUnavailable => 'Không tải được hình ảnh';

  @override
  String get taskDetailAllProperties => 'Tất cả thuộc tính';

  @override
  String get taskDetailCreateMore => 'Tạo thêm';

  @override
  String get taskDetailDiscardAction => 'Bỏ thay đổi';

  @override
  String get taskDetailDiscardDescription => 'Các thay đổi của bạn cho tác vụ này chưa được lưu.';

  @override
  String get taskDetailDiscardTitle => 'Bỏ các thay đổi?';

  @override
  String get taskDetailEditTitle => 'Sửa tiêu đề';

  @override
  String get taskDetailKeepEditing => 'Tiếp tục chỉnh sửa';

  @override
  String get taskDetailNoEstimate => 'Chưa ước lượng';

  @override
  String get taskDetailNoProjects => 'Không có dự án';

  @override
  String get taskDetailNoRelationships => 'Chưa có tác vụ liên kết';

  @override
  String get taskEstimatesAccessDeniedDescription => 'Bạn cần quyền quản lý dự án trong không gian làm việc này để thay đổi cài đặt ước lượng của bảng công việc.';

  @override
  String get taskEstimatesAccessDeniedTitle => 'Quyền truy cập bị hạn chế';

  @override
  String get taskEstimatesAllowZeroEstimates => 'Cho phép ước lượng bằng 0';

  @override
  String get taskEstimatesAllowZeroEstimatesDescription => 'Khi bật, các công việc có thể được ước lượng bằng giá trị 0 và sẽ đóng góp 0 vào tổng ước lượng.';

  @override
  String get taskEstimatesBoardConfigTitle => 'Cấu hình ước lượng của bảng';

  @override
  String get taskEstimatesConfiguredBoards => 'Đã cấu hình';

  @override
  String get taskEstimatesCountUnestimatedIssues => 'Đếm các công việc chưa ước lượng';

  @override
  String get taskEstimatesCountUnestimatedIssuesDescription => 'Khi bật, các công việc chưa ước lượng sẽ được tính là 1 đơn vị vào tổng ước lượng. Khi tắt, chúng sẽ được tính là 0.';

  @override
  String get taskEstimatesDescription => 'Cấu hình phương pháp ước lượng cho các bảng công việc và xem mức độ áp dụng hiện tại.';

  @override
  String get taskEstimatesDialogEstimationMethod => 'Phương pháp ước lượng';

  @override
  String get taskEstimatesDialogEstimationOptions => 'Tùy chọn ước lượng';

  @override
  String taskEstimatesDialogRangeTitle(String label) {
    return 'Phạm vi $label';
  }

  @override
  String get taskEstimatesDialogSave => 'Cập nhật ước lượng';

  @override
  String get taskEstimatesDialogSelectedConfiguration => 'Cấu hình đã chọn';

  @override
  String taskEstimatesDialogTitle(String boardName) {
    return 'Chỉnh sửa $boardName';
  }

  @override
  String get taskEstimatesDistributionTitle => 'Phương pháp ước lượng';

  @override
  String get taskEstimatesExtendedBadge => 'Mở rộng';

  @override
  String get taskEstimatesExtendedRangeBoards => 'Phạm vi mở rộng';

  @override
  String get taskEstimatesNoBoardsDescription => 'Hãy tạo bảng công việc trước, sau đó quay lại đây để cấu hình phương pháp ước lượng.';

  @override
  String get taskEstimatesNoBoardsTitle => 'Không tìm thấy bảng nào';

  @override
  String get taskEstimatesRangeExtended => 'Phạm vi mở rộng';

  @override
  String get taskEstimatesRangeStandard => 'Phạm vi tiêu chuẩn';

  @override
  String get taskEstimatesTitle => 'Ước lượng';

  @override
  String get taskEstimatesTotalBoards => 'Tổng số bảng';

  @override
  String get taskEstimatesTypeExponentialExtendedZeroDisabled => 'Dãy lũy thừa mở rộng: 1, 2, 4, 8, 16, 32, 64.';

  @override
  String get taskEstimatesTypeExponentialExtendedZeroEnabled => 'Dãy lũy thừa mở rộng: 0, 1, 2, 4, 8, 16, 32, 64.';

  @override
  String get taskEstimatesTypeExponentialLabel => 'Lũy thừa';

  @override
  String get taskEstimatesTypeExponentialStandardZeroDisabled => 'Dãy lũy thừa: 1, 2, 4, 8, 16.';

  @override
  String get taskEstimatesTypeExponentialStandardZeroEnabled => 'Dãy lũy thừa: 0, 1, 2, 4, 8, 16.';

  @override
  String get taskEstimatesTypeFibonacciExtendedZeroDisabled => 'Dãy Fibonacci mở rộng: 1, 2, 3, 5, 8, 13, 21.';

  @override
  String get taskEstimatesTypeFibonacciExtendedZeroEnabled => 'Dãy Fibonacci mở rộng: 0, 1, 2, 3, 5, 8, 13, 21.';

  @override
  String get taskEstimatesTypeFibonacciLabel => 'Fibonacci';

  @override
  String get taskEstimatesTypeFibonacciStandardZeroDisabled => 'Dãy Fibonacci: 1, 2, 3, 5, 8.';

  @override
  String get taskEstimatesTypeFibonacciStandardZeroEnabled => 'Dãy Fibonacci: 0, 1, 2, 3, 5, 8.';

  @override
  String get taskEstimatesTypeLinearExtendedZeroDisabled => 'Dãy tuyến tính mở rộng: 1, 2, 3, 4, 5, 6, 7.';

  @override
  String get taskEstimatesTypeLinearExtendedZeroEnabled => 'Dãy tuyến tính mở rộng: 0, 1, 2, 3, 4, 5, 6, 7.';

  @override
  String get taskEstimatesTypeLinearLabel => 'Tuyến tính';

  @override
  String get taskEstimatesTypeLinearStandardZeroDisabled => 'Dãy tuyến tính: 1, 2, 3, 4, 5.';

  @override
  String get taskEstimatesTypeLinearStandardZeroEnabled => 'Dãy tuyến tính: 0, 1, 2, 3, 4, 5.';

  @override
  String get taskEstimatesTypeNoneDescription => 'Không có phương pháp ước lượng nào được cấu hình cho bảng này.';

  @override
  String get taskEstimatesTypeNoneLabel => 'Không có';

  @override
  String get taskEstimatesTypeTshirtExtended => 'Kích cỡ áo mở rộng: -, XS, S, M, L, XL, XXL, XXXL.';

  @override
  String get taskEstimatesTypeTshirtExtendedZeroDisabled => 'Kích cỡ áo mở rộng: XS, S, M, L, XL, XXL, XXXL.';

  @override
  String get taskEstimatesTypeTshirtExtendedZeroEnabled => 'Kích cỡ áo mở rộng: -, XS, S, M, L, XL, XXL, XXXL.';

  @override
  String get taskEstimatesTypeTshirtLabel => 'Áo thun';

  @override
  String get taskEstimatesTypeTshirtStandard => 'Kích cỡ áo: -, XS, S, M, L, XL.';

  @override
  String get taskEstimatesTypeTshirtStandardZeroDisabled => 'Kích cỡ áo: XS, S, M, L, XL.';

  @override
  String get taskEstimatesTypeTshirtStandardZeroEnabled => 'Kích cỡ áo: -, XS, S, M, L, XL.';

  @override
  String get taskEstimatesUnnamedBoard => 'Bảng chưa đặt tên';

  @override
  String get taskEstimatesUpdateSuccess => 'Đã cập nhật ước lượng thành công.';

  @override
  String get taskLabelsColorInvalid => 'Nhập mã màu hex hợp lệ';

  @override
  String get taskLabelsCreate => 'Tạo nhãn';

  @override
  String get taskLabelsCreated => 'Đã tạo nhãn.';

  @override
  String get taskLabelsDelete => 'Xóa nhãn';

  @override
  String get taskLabelsDeleteConfirm => 'Xóa nhãn này?';

  @override
  String get taskLabelsDeleted => 'Đã xóa nhãn.';

  @override
  String get taskLabelsEdit => 'Sửa nhãn';

  @override
  String get taskLabelsEmptyDescription => 'Tạo nhãn để gắn thẻ và sắp xếp công việc.';

  @override
  String get taskLabelsEmptyTitle => 'Chưa có nhãn';

  @override
  String get taskLabelsName => 'Tên nhãn';

  @override
  String get taskLabelsNameRequired => 'Tên nhãn là bắt buộc';

  @override
  String get taskLabelsTab => 'Nhãn';

  @override
  String get taskLabelsUpdated => 'Đã cập nhật nhãn.';

  @override
  String get taskPortfolioAccessDeniedDescription => 'Bạn cần quyền quản lý dự án trong không gian làm việc này để quản lý dự án và sáng kiến.';

  @override
  String get taskPortfolioAccessDeniedTitle => 'Quyền truy cập bị hạn chế';

  @override
  String get taskPortfolioAllProjectsLinked => 'Tất cả dự án trong không gian làm việc đã được liên kết.';

  @override
  String get taskPortfolioClearSelection => 'Xóa';

  @override
  String get taskPortfolioCreateInitiative => 'Tạo sáng kiến';

  @override
  String get taskPortfolioCreateProject => 'Tạo dự án';

  @override
  String get taskPortfolioDeleteInitiative => 'Xóa sáng kiến';

  @override
  String get taskPortfolioDeleteInitiativeConfirm => 'Xóa sáng kiến này?';

  @override
  String get taskPortfolioDeleteProject => 'Xóa dự án';

  @override
  String get taskPortfolioDeleteProjectConfirm => 'Xóa dự án này?';

  @override
  String get taskPortfolioDeleteUpdate => 'Xóa cập nhật';

  @override
  String get taskPortfolioDeleteUpdateConfirm => 'Xóa cập nhật này?';

  @override
  String get taskPortfolioEditInitiative => 'Sửa sáng kiến';

  @override
  String get taskPortfolioEditProject => 'Sửa dự án';

  @override
  String get taskPortfolioEditUpdate => 'Sửa cập nhật';

  @override
  String get taskPortfolioInitiativeCreated => 'Đã tạo sáng kiến.';

  @override
  String get taskPortfolioInitiativeDeleted => 'Đã xóa sáng kiến.';

  @override
  String get taskPortfolioInitiativeDescriptionHint => 'Mô tả kết quả của sáng kiến';

  @override
  String get taskPortfolioInitiativeName => 'Tên sáng kiến';

  @override
  String get taskPortfolioInitiativeNameRequired => 'Tên sáng kiến là bắt buộc';

  @override
  String get taskPortfolioInitiativeProjectsLinked => 'dự án liên kết';

  @override
  String get taskPortfolioInitiativeStatus => 'Trạng thái sáng kiến';

  @override
  String get taskPortfolioInitiativeStatusActive => 'Đang hoạt động';

  @override
  String get taskPortfolioInitiativeStatusCancelled => 'Đã hủy';

  @override
  String get taskPortfolioInitiativeStatusCompleted => 'Hoàn thành';

  @override
  String get taskPortfolioInitiativeStatusOnHold => 'Tạm dừng';

  @override
  String get taskPortfolioInitiativeUpdated => 'Đã cập nhật sáng kiến.';

  @override
  String get taskPortfolioInitiativesEmptyDescription => 'Tạo một sáng kiến để nhóm các dự án liên quan dưới cùng một kết quả chung.';

  @override
  String get taskPortfolioInitiativesEmptyTitle => 'Chưa có sáng kiến';

  @override
  String get taskPortfolioInitiativesTab => 'Sáng kiến';

  @override
  String get taskPortfolioLinkProject => 'Liên kết dự án';

  @override
  String get taskPortfolioLinkTask => 'Liên kết nhiệm vụ';

  @override
  String get taskPortfolioLinkedProjects => 'Dự án đã liên kết';

  @override
  String get taskPortfolioLinkedTasks => 'Nhiệm vụ liên kết';

  @override
  String get taskPortfolioManageProjects => 'Quản lý dự án';

  @override
  String get taskPortfolioNoAvailableProjects => 'Chọn dự án';

  @override
  String get taskPortfolioNoAvailableTasks => 'Tất cả nhiệm vụ khả dụng đã được liên kết với dự án này.';

  @override
  String get taskPortfolioNoDescription => 'Chưa có mô tả';

  @override
  String get taskPortfolioNoLinkedProjects => 'Chưa có dự án nào được liên kết';

  @override
  String get taskPortfolioNoLinkedTasks => 'Chưa có nhiệm vụ nào được liên kết';

  @override
  String get taskPortfolioNoMatchingTasks => 'Không có nhiệm vụ nào khớp với từ khóa tìm kiếm.';

  @override
  String get taskPortfolioNoProjectUpdates => 'Chưa có cập nhật nào';

  @override
  String get taskPortfolioPickDate => 'Chọn ngày';

  @override
  String get taskPortfolioPostUpdate => 'Đăng cập nhật';

  @override
  String get taskPortfolioPostingUpdate => 'Đang đăng...';

  @override
  String get taskPortfolioProjectArchived => 'Đã lưu trữ';

  @override
  String get taskPortfolioProjectArchivedHint => 'Ẩn dự án này khỏi các chế độ xem lập kế hoạch đang hoạt động.';

  @override
  String get taskPortfolioProjectCompletedTasks => 'đã hoàn thành';

  @override
  String get taskPortfolioProjectCompletion => 'Tiến độ hoàn thành';

  @override
  String get taskPortfolioProjectCreated => 'Đã tạo dự án.';

  @override
  String get taskPortfolioProjectDeleted => 'Đã xóa dự án.';

  @override
  String get taskPortfolioProjectDescriptionHint => 'Mô tả mục tiêu của dự án';

  @override
  String get taskPortfolioProjectDetailsTitle => 'Chi tiết dự án';

  @override
  String get taskPortfolioProjectEndDate => 'Ngày kết thúc';

  @override
  String get taskPortfolioProjectHealth => 'Tình trạng tiến độ';

  @override
  String get taskPortfolioProjectHealthAtRisk => 'Có rủi ro';

  @override
  String get taskPortfolioProjectHealthOffTrack => 'Chệch tiến độ';

  @override
  String get taskPortfolioProjectHealthOnTrack => 'Đúng tiến độ';

  @override
  String get taskPortfolioProjectLead => 'Người phụ trách';

  @override
  String get taskPortfolioProjectLinked => 'Đã liên kết dự án.';

  @override
  String get taskPortfolioProjectName => 'Tên dự án';

  @override
  String get taskPortfolioProjectNameRequired => 'Tên dự án là bắt buộc';

  @override
  String get taskPortfolioProjectNoHealth => 'Chưa có tình trạng';

  @override
  String get taskPortfolioProjectNoLead => 'Chưa có người phụ trách';

  @override
  String get taskPortfolioProjectNotFoundDescription => 'Dự án này không còn khả dụng trong không gian làm việc hiện tại.';

  @override
  String get taskPortfolioProjectNotFoundTitle => 'Không tìm thấy dự án';

  @override
  String get taskPortfolioProjectPriority => 'Mức ưu tiên';

  @override
  String get taskPortfolioProjectPriorityCritical => 'Nghiêm trọng';

  @override
  String get taskPortfolioProjectPriorityHigh => 'Cao';

  @override
  String get taskPortfolioProjectPriorityLow => 'Thấp';

  @override
  String get taskPortfolioProjectPriorityNormal => 'Bình thường';

  @override
  String get taskPortfolioProjectStartDate => 'Ngày bắt đầu';

  @override
  String get taskPortfolioProjectStats => 'Thống kê dự án';

  @override
  String get taskPortfolioProjectStatus => 'Trạng thái dự án';

  @override
  String get taskPortfolioProjectStatusActive => 'Đang hoạt động';

  @override
  String get taskPortfolioProjectStatusBacklog => 'Tồn đọng';

  @override
  String get taskPortfolioProjectStatusCancelled => 'Đã hủy';

  @override
  String get taskPortfolioProjectStatusCompleted => 'Hoàn thành';

  @override
  String get taskPortfolioProjectStatusInProgress => 'Đang thực hiện';

  @override
  String get taskPortfolioProjectStatusInReview => 'Đang rà soát';

  @override
  String get taskPortfolioProjectStatusInTesting => 'Đang kiểm thử';

  @override
  String get taskPortfolioProjectStatusOnHold => 'Tạm dừng';

  @override
  String get taskPortfolioProjectStatusPlanned => 'Đã lên kế hoạch';

  @override
  String get taskPortfolioProjectTasks => 'Nhiệm vụ';

  @override
  String get taskPortfolioProjectTasksLinked => 'tác vụ liên kết';

  @override
  String taskPortfolioProjectTasksProgress(int completed, int total) {
    return '$completed/$total nhiệm vụ';
  }

  @override
  String get taskPortfolioProjectTimeline => 'Mốc thời gian';

  @override
  String get taskPortfolioProjectUnlinked => 'Đã gỡ liên kết dự án.';

  @override
  String get taskPortfolioProjectUpdated => 'Đã cập nhật dự án.';

  @override
  String get taskPortfolioProjectUpdates => 'Cập nhật dự án';

  @override
  String get taskPortfolioProjectsEmptyDescription => 'Tạo dự án đầu tiên để tổ chức công việc vượt ra ngoài từng tác vụ riêng lẻ.';

  @override
  String get taskPortfolioProjectsEmptyTitle => 'Chưa có dự án';

  @override
  String get taskPortfolioProjectsTab => 'Dự án';

  @override
  String get taskPortfolioSearchTasksHint => 'Tìm kiếm nhiệm vụ';

  @override
  String get taskPortfolioSelectTask => 'Chọn nhiệm vụ';

  @override
  String get taskPortfolioSelectTaskHint => 'Chọn một nhiệm vụ';

  @override
  String get taskPortfolioTaskLinked => 'Đã liên kết nhiệm vụ.';

  @override
  String get taskPortfolioTaskUnlinked => 'Đã gỡ liên kết nhiệm vụ.';

  @override
  String get taskPortfolioTitle => 'Danh mục';

  @override
  String get taskPortfolioUnknownUser => 'Người dùng không xác định';

  @override
  String get taskPortfolioUnlinkTask => 'Gỡ liên kết nhiệm vụ';

  @override
  String get taskPortfolioUpdateCannotBeEmpty => 'Nội dung cập nhật không được để trống';

  @override
  String get taskPortfolioUpdateDeleted => 'Đã xóa cập nhật.';

  @override
  String get taskPortfolioUpdateEdited => 'Đã chỉnh sửa';

  @override
  String get taskPortfolioUpdatePlaceholder => 'Chia sẻ tiến độ mới nhất, trở ngại hoặc kết quả nổi bật...';

  @override
  String get taskPortfolioUpdatePosted => 'Đã đăng cập nhật.';

  @override
  String get taskPortfolioUpdateSaved => 'Đã lưu cập nhật.';

  @override
  String get taskQuickActionsDueDate => 'Hạn chót';

  @override
  String get taskQuickActionsNoDate => 'Không có';

  @override
  String get taskQuickActionsNoLabels => 'Chưa có nhãn';

  @override
  String get taskQuickActionsRemoveStartDate => 'Xóa ngày bắt đầu';

  @override
  String get taskQuickActionsStatus => 'Trạng thái';

  @override
  String get taskQuickActionsUnassigned => 'Chưa giao cho ai';

  @override
  String get taskSettingsDockLabel => 'Cài đặt';

  @override
  String get taskSettingsEstimateNotSet => 'Chưa đặt';

  @override
  String get taskSettingsOrganiseSection => 'Sắp xếp';

  @override
  String get taskSettingsTitle => 'Cài đặt công việc';

  @override
  String get taskTimelineRangeMonth => 'Tháng';

  @override
  String get taskTimelineRangeTitle => 'Khoảng thời gian';

  @override
  String get taskTimelineRangeTwoWeeks => '2 tuần';

  @override
  String get taskTimelineRangeWeek => 'Tuần';

  @override
  String taskTimelineDaysLate(int days) {
    return '$days ngày';
  }

  @override
  String taskTimelineDaysLateLong(int days) {
    return 'Trễ $days ngày';
  }

  @override
  String get taskTimelineEmptyMonth => 'Tháng này chưa có lịch';

  @override
  String get taskTimelineEmptyTwoWeeks => 'Hai tuần này chưa có lịch';

  @override
  String get taskTimelineEmptyWeek => 'Tuần này chưa có lịch';

  @override
  String get taskTimelineRescheduleFailed => 'Không thể đổi lịch công việc. Vui lòng thử lại.';

  @override
  String get taskTimelineRescheduleHint => 'Nhấn giữ rồi kéo để đổi ngày';

  @override
  String get taskTimelineScheduleTask => 'Lên lịch công việc';

  @override
  String taskTimelineOverdueCount(int count) {
    return 'Quá hạn $count';
  }

  @override
  String get taskTimelineTodayButton => 'Hôm nay';

  @override
  String taskTimelineUndatedCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count công việc chưa có ngày',
    );
    return '$_temp0';
  }

  @override
  String get tasksBoardFilter => 'Bảng';

  @override
  String get tasksChooseBoard => 'Chọn bảng';

  @override
  String get tasksMarkedComplete => 'Đã hoàn thành công việc';

  @override
  String get tasksMyTasks => 'Việc của tôi';

  @override
  String get tasksNoBoardsToChoose => 'Không có bảng đang hoạt động';

  @override
  String get tasksNoDateSection => 'Chưa có hạn';

  @override
  String get tasksNoFilterMatches => 'Không có công việc phù hợp với bộ lọc';

  @override
  String get tasksNoListsToChoose => 'Không có danh sách để thêm công việc';

  @override
  String get tasksSnooze => 'Dời hạn';

  @override
  String get tasksSubtasks => 'Công việc con';

  @override
  String get tasksTodaySection => 'Hôm nay';

  @override
  String get tasksUndo => 'Hoàn tác';

  @override
  String get tasksAllCaughtUp => 'Đã hoàn thành tất cả!';

  @override
  String get tasksAllCaughtUpSubtitle => 'Không có công việc cần xử lý';

  @override
  String get tasksCompleteByEndOfDay => 'Hoàn thành trước cuối ngày';

  @override
  String get tasksCompleted => 'Đã hoàn thành';

  @override
  String tasksCompletedCount(int count) {
    return 'Đã hoàn thành $count';
  }

  @override
  String get tasksCreate => 'Tạo công việc';

  @override
  String get tasksDueToday => 'Hôm nay';

  @override
  String get tasksEmpty => 'Chưa có công việc';

  @override
  String get tasksGoodAfternoon => 'Chào buổi chiều';

  @override
  String get tasksGoodEvening => 'Chào buổi tối';

  @override
  String get tasksGoodMorning => 'Chào buổi sáng';

  @override
  String get tasksGoodNight => 'Chúc ngủ ngon';

  @override
  String get tasksLoadError => 'Không thể tải công việc lúc này';

  @override
  String get tasksOverdue => 'Quá hạn';

  @override
  String get tasksPlanAhead => 'Lên kế hoạch sớm';

  @override
  String get tasksPriorityHigh => 'Cao';

  @override
  String get tasksPriorityLow => 'Thấp';

  @override
  String get tasksPriorityMedium => 'Trung bình';

  @override
  String get tasksPriorityNone => 'Không có';

  @override
  String get tasksPriorityUrgent => 'Khẩn cấp';

  @override
  String get tasksRequiresAttention => 'Cần xử lý ngay';

  @override
  String get tasksTitle => 'Công việc';

  @override
  String get tasksUntitled => 'Công việc chưa có tiêu đề';

  @override
  String get tasksUpcoming => 'Sắp tới';

  @override
  String get timerActiveUsers => 'Người dùng hoạt động';

  @override
  String get timerActivityHeatmap => 'Hoạt động';

  @override
  String get timerAddCategory => 'Thêm danh mục';

  @override
  String get timerAddMissedEntry => 'Thêm mục bị thiếu';

  @override
  String get timerAdvanced => 'Nâng cao';

  @override
  String timerAllEditsRequireApproval(String date) {
    return 'Tất cả các chỉnh sửa thời gian phải được gửi dưới dạng yêu cầu phê duyệt. Phiên này từ $date.';
  }

  @override
  String get timerApprove => 'Duyệt';

  @override
  String timerAttachmentCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tệp đính kèm',
      one: '1 tệp đính kèm',
      zero: 'Không có tệp đính kèm',
    );
    return '$_temp0';
  }

  @override
  String get timerAutoStartBreaks => 'Tự động bắt đầu nghỉ';

  @override
  String get timerAutoStartFocus => 'Tự động bắt đầu tập trung';

  @override
  String get timerCategory => 'Danh mục';

  @override
  String get timerCategoryColor => 'Màu sắc';

  @override
  String get timerCategoryColorLime => 'Xanh chanh';

  @override
  String get timerCategoryColorNone => 'Không';

  @override
  String get timerCategoryColorRose => 'Hồng hoa hồng';

  @override
  String get timerCategoryColorSky => 'Xanh da trời';

  @override
  String get timerCategoryColorTeal => 'Xanh mòng két';

  @override
  String get timerCategoryCreateInProgress => 'Đang tạo danh mục...';

  @override
  String get timerCategoryCreateSuccess => 'Đã tạo danh mục';

  @override
  String get timerCategoryDescription => 'Mô tả';

  @override
  String get timerCategoryName => 'Tên danh mục';

  @override
  String get timerCreateCategory => 'Tạo danh mục';

  @override
  String timerDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count ngày',
      one: '$count ngày',
    );
    return '$_temp0';
  }

  @override
  String get timerDeleteConfirm => 'Xóa phiên này?';

  @override
  String get timerDeleteSession => 'Xóa phiên';

  @override
  String get timerDescription => 'Mô tả';

  @override
  String get timerDiscardSession => 'Hủy phiên';

  @override
  String get timerDuration => 'Thời lượng';

  @override
  String get timerEditSession => 'Sửa phiên';

  @override
  String get timerEndTime => 'Thời gian kết thúc';

  @override
  String get timerFocusTime => 'Thời gian tập trung';

  @override
  String get timerGoalsActive => 'Hoạt động';

  @override
  String timerGoalsActiveCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '# mục tiêu hoạt động',
      one: '# mục tiêu hoạt động',
    );
    return '$_temp0';
  }

  @override
  String get timerGoalsActiveLabel => 'Mục tiêu đang hoạt động';

  @override
  String get timerGoalsAdd => 'Thêm mục tiêu';

  @override
  String get timerGoalsCategory => 'Danh mục';

  @override
  String get timerGoalsCreate => 'Tạo mục tiêu';

  @override
  String get timerGoalsCreateSuccess => 'Đã tạo mục tiêu';

  @override
  String get timerGoalsCreateTitle => 'Tạo mục tiêu';

  @override
  String get timerGoalsDailyMinutes => 'Mục tiêu mỗi ngày (phút)';

  @override
  String get timerGoalsDailyProgress => 'Tiến độ ngày';

  @override
  String get timerGoalsDailyTarget => 'Mục tiêu ngày';

  @override
  String get timerGoalsDailyValidation => 'Mục tiêu mỗi ngày phải lớn hơn 0.';

  @override
  String get timerGoalsDelete => 'Xóa';

  @override
  String get timerGoalsDeleteDescription => 'Hành động này không thể hoàn tác.';

  @override
  String get timerGoalsDeleteSuccess => 'Đã xóa mục tiêu';

  @override
  String get timerGoalsDeleteTitle => 'Xóa mục tiêu?';

  @override
  String get timerGoalsEdit => 'Sửa';

  @override
  String get timerGoalsEditTitle => 'Sửa mục tiêu';

  @override
  String get timerGoalsEmptyDescription => 'Tạo mục tiêu đầu tiên để theo dõi tiến độ theo ngày và tuần.';

  @override
  String get timerGoalsEmptyTitle => 'Chưa có mục tiêu';

  @override
  String get timerGoalsGeneral => 'Tổng quát';

  @override
  String get timerGoalsInactive => 'Không hoạt động';

  @override
  String get timerGoalsOperationFailed => 'Không thể lưu thay đổi mục tiêu.';

  @override
  String get timerGoalsSave => 'Lưu mục tiêu';

  @override
  String get timerGoalsSubtitle => 'Theo dõi mục tiêu tập trung theo ngày và tuần';

  @override
  String get timerGoalsTitle => 'Mục tiêu';

  @override
  String get timerGoalsUpdateSuccess => 'Đã cập nhật mục tiêu';

  @override
  String get timerGoalsWeeklyMinutesOptional => 'Mục tiêu mỗi tuần (phút, không bắt buộc)';

  @override
  String get timerGoalsWeeklyProgress => 'Tiến độ tuần';

  @override
  String get timerGoalsWeeklyTarget => 'Mục tiêu tuần';

  @override
  String get timerGoalsWeeklyValidation => 'Mục tiêu mỗi tuần phải lớn hơn 0.';

  @override
  String timerHeatmapActiveDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count ngày hoạt động',
      one: '$count ngày hoạt động',
    );
    return '$_temp0';
  }

  @override
  String get timerHeatmapActiveDaysLabel => 'Ngày hoạt động';

  @override
  String get timerHeatmapFri => 'T6';

  @override
  String get timerHeatmapLegendLess => 'Ít';

  @override
  String get timerHeatmapLegendMore => 'Nhiều';

  @override
  String get timerHeatmapLessThanMinute => '<1p';

  @override
  String get timerHeatmapMon => 'T2';

  @override
  String timerHeatmapMonthCompact(int month) {
    return 'Thg $month';
  }

  @override
  String timerHeatmapMonthNarrowColumn(int month) {
    return '$month';
  }

  @override
  String get timerHeatmapNoActivityYet => 'Chưa có hoạt động';

  @override
  String get timerHeatmapSat => 'T7';

  @override
  String timerHeatmapSessions(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count phiên',
      one: '$count phiên',
    );
    return '$_temp0';
  }

  @override
  String get timerHeatmapSessionsLabel => 'Phiên';

  @override
  String get timerHeatmapStartTracking => 'Bắt đầu theo dõi để xây dựng nhịp hoạt động của bạn';

  @override
  String get timerHeatmapSun => 'CN';

  @override
  String get timerHeatmapThu => 'T5';

  @override
  String get timerHeatmapTotal => 'Tổng';

  @override
  String timerHeatmapTrackedThisYear(String duration) {
    return 'Đã theo dõi $duration trong năm nay';
  }

  @override
  String get timerHeatmapTue => 'T3';

  @override
  String get timerHeatmapViewCalendarOnly => 'Lịch';

  @override
  String get timerHeatmapViewCompactCards => 'Thẻ';

  @override
  String get timerHeatmapViewHybrid => 'Kết hợp';

  @override
  String get timerHeatmapViewOriginal => 'Gốc';

  @override
  String get timerHeatmapViewTitle => 'Chế độ xem';

  @override
  String get timerHeatmapWed => 'T4';

  @override
  String get timerHeatmapYearPattern => 'Mẫu hoạt động';

  @override
  String get timerHistory => 'Lịch sử';

  @override
  String get timerHistoryEndOfList => 'Bạn đã xem hết danh sách';

  @override
  String get timerHistoryLoadMore => 'Tải thêm';

  @override
  String get timerHistoryNoSessionsForPeriod => 'Không có phiên nào trong khoảng thời gian này';

  @override
  String get timerHistoryOverview => 'Tổng quan theo kỳ';

  @override
  String get timerHistoryPickerCurrent => 'Hiện tại';

  @override
  String get timerHistoryPickerYearTitle => 'Năm';

  @override
  String get timerHistoryTotalTime => 'Tổng thời gian';

  @override
  String get timerHourUnitShort => 'h';

  @override
  String get timerInfoRequired => 'Thông tin (bắt buộc)';

  @override
  String get timerInvalidDuration => 'Thời lượng không hợp lệ';

  @override
  String get timerLinkTask => 'Nhiệm vụ';

  @override
  String get timerLongBreak => 'Nghỉ dài';

  @override
  String get timerManagementTitle => 'Quản lý';

  @override
  String get timerMinuteUnitShort => 'p';

  @override
  String get timerMissedEntrySavedContent => 'Mục thời gian bỏ lỡ của bạn đã được thêm thành công.';

  @override
  String get timerMissedEntrySavedTitle => 'Đã lưu mục';

  @override
  String get timerNoCategory => 'Không có danh mục';

  @override
  String get timerNoSessions => 'Chưa có phiên nào';

  @override
  String get timerPause => 'Tạm dừng';

  @override
  String get timerPaused => 'Tạm dừng';

  @override
  String get timerPomodoro => 'Pomodoro';

  @override
  String get timerPomodoroBreakDoneBody => 'Sẵn sàng cho lượt tập trung tiếp theo?';

  @override
  String get timerPomodoroBreakDoneTitle => 'Hết giờ nghỉ';

  @override
  String timerPomodoroCycle(int current, int total) {
    return 'Lượt tập trung $current/$total';
  }

  @override
  String get timerPomodoroFocusDoneBody => 'Đến giờ nghỉ rồi.';

  @override
  String get timerPomodoroFocusDoneTitle => 'Đã xong lượt tập trung';

  @override
  String get timerPomodoroOrphanedSession => 'Không thể bắt đầu tập trung và một bộ bấm giờ vừa tạo có thể vẫn đang chạy. Hãy kiểm tra trang Bấm giờ.';

  @override
  String get timerPomodoroOtherRunning => 'Một bộ bấm giờ khác đang chạy. Dừng nó ở trang Bấm giờ để tiếp tục lượt tập trung này.';

  @override
  String timerPomodoroRemaining(String minutes, String seconds) {
    return 'Còn $minutes:$seconds';
  }

  @override
  String get timerPomodoroSettings => 'Cài đặt Pomodoro';

  @override
  String get timerPomodoroSettingsDescription => 'Điều chỉnh thời gian tập trung, thời gian nghỉ và tự động chuyển giữa các phiên.';

  @override
  String get timerPomodoroSkip => 'Bỏ qua';

  @override
  String get timerPomodoroStart => 'Bắt đầu tập trung';

  @override
  String timerPomodoroSummary(int focus, int rest) {
    return '$focus phút tập trung · $rest phút nghỉ';
  }

  @override
  String get timerProofOfWorkRequired => 'Cần ít nhất một ảnh minh chứng.';

  @override
  String get timerReasonOptional => 'Lý do (không bắt buộc)';

  @override
  String get timerRecentSessions => 'Phiên gần đây';

  @override
  String get timerReject => 'Từ chối';

  @override
  String get timerRequestActivity => 'Hoạt động';

  @override
  String get timerRequestActivityActionCommentAdded => 'đã thêm bình luận';

  @override
  String get timerRequestActivityActionCommentDeleted => 'đã xóa bình luận';

  @override
  String get timerRequestActivityActionCommentUpdated => 'đã cập nhật bình luận';

  @override
  String get timerRequestActivityActionContentUpdated => 'đã cập nhật nội dung';

  @override
  String get timerRequestActivityActionCreated => 'đã tạo';

  @override
  String get timerRequestActivityActionStatusChanged => 'đã thay đổi trạng thái';

  @override
  String get timerRequestActivityCommentAdded => 'đã thêm bình luận';

  @override
  String get timerRequestActivityCommentDeleted => 'đã xóa bình luận';

  @override
  String get timerRequestActivityCommentUpdated => 'đã cập nhật bình luận';

  @override
  String get timerRequestActivityContentUpdated => 'đã cập nhật nội dung yêu cầu';

  @override
  String get timerRequestActivityCreated => 'đã tạo yêu cầu này';

  @override
  String get timerRequestActivityFeedbackLabel => 'Phản hồi';

  @override
  String get timerRequestActivityFieldDescription => 'Mô tả';

  @override
  String get timerRequestActivityFieldEndTime => 'Thời gian kết thúc';

  @override
  String get timerRequestActivityFieldStartTime => 'Thời gian bắt đầu';

  @override
  String get timerRequestActivityFieldTitle => 'Tiêu đề';

  @override
  String get timerRequestActivityItemsPerPage => 'Mục mỗi trang';

  @override
  String timerRequestActivityPageInfo(int current, int total) {
    return 'Trang $current / $total';
  }

  @override
  String get timerRequestActivityStatusChanged => 'đã thay đổi trạng thái yêu cầu';

  @override
  String get timerRequestActivityTitleLabel => 'Tiêu đề';

  @override
  String get timerRequestActivityUnknownUser => 'Người dùng không xác định';

  @override
  String get timerRequestActivityUpdated => 'đã cập nhật yêu cầu này';

  @override
  String get timerRequestAddComment => 'Thêm bình luận...';

  @override
  String get timerRequestAddImage => 'Thêm ảnh';

  @override
  String get timerRequestApproved => 'Đã duyệt';

  @override
  String timerRequestApprovedByAt(String name, String date) {
    return 'Đã duyệt bởi $name vào $date';
  }

  @override
  String get timerRequestCancelEditComment => 'Hủy';

  @override
  String get timerRequestComments => 'Bình luận';

  @override
  String get timerRequestDeleteComment => 'Xóa bình luận';

  @override
  String get timerRequestDeleteCommentConfirm => 'Xóa bình luận này?';

  @override
  String get timerRequestDescription => 'Mô tả';

  @override
  String get timerRequestDescriptionOptional => 'Mô tả (không bắt buộc)';

  @override
  String get timerRequestEdit => 'Chỉnh sửa';

  @override
  String get timerRequestEditRequest => 'Chỉnh sửa yêu cầu';

  @override
  String get timerRequestInfo => 'Yêu cầu thông tin';

  @override
  String timerRequestInfoRequestedBy(String name) {
    return 'Đã yêu cầu thông tin bởi $name';
  }

  @override
  String get timerRequestLastModifiedBy => 'Chỉnh sửa gần nhất bởi';

  @override
  String get timerRequestNeedsInfo => 'Cần thêm thông tin';

  @override
  String get timerRequestNeedsInfoReason => 'Lý do cần thêm thông tin';

  @override
  String get timerRequestNoActivity => 'Chưa có hoạt động';

  @override
  String get timerRequestNoComments => 'Chưa có bình luận';

  @override
  String get timerRequestPending => 'Đang chờ';

  @override
  String get timerRequestPostComment => 'Đăng';

  @override
  String timerRequestProofImagesCount(int current, int max) {
    return 'Ảnh: $current/$max';
  }

  @override
  String get timerRequestRejected => 'Bị từ chối';

  @override
  String timerRequestRejectedByAt(String name, String date) {
    return 'Đã từ chối bởi $name vào $date';
  }

  @override
  String get timerRequestRejectionReason => 'Lý do từ chối';

  @override
  String get timerRequestResubmit => 'Gửi lại yêu cầu';

  @override
  String get timerRequestRevertToApproved => 'Hoàn tác về Đã duyệt';

  @override
  String get timerRequestRevertToRejected => 'Hoàn tác về Đã từ chối';

  @override
  String get timerRequestSubmittedContent => 'Mục thời gian của bạn đã được gửi để duyệt.';

  @override
  String get timerRequestSubmittedTitle => 'Đã gửi yêu cầu';

  @override
  String get timerRequestUpdated => 'Đã cập nhật yêu cầu';

  @override
  String get timerRequestsFilterAllStatuses => 'Tất cả';

  @override
  String get timerRequestsFilterAllUsers => 'Tất cả người dùng';

  @override
  String get timerRequestsFilterApply => 'Áp dụng bộ lọc';

  @override
  String get timerRequestsFilterClear => 'Xóa bộ lọc';

  @override
  String get timerRequestsFilterStatusLabel => 'Trạng thái';

  @override
  String get timerRequestsFilterTitle => 'Lọc yêu cầu';

  @override
  String get timerRequestsFilterUserLabel => 'Người dùng';

  @override
  String get timerRequestsOpenFailed => 'Không thể mở yêu cầu này lúc này.';

  @override
  String get timerRequestsStatusChangeGracePeriodHelp => 'Đặt số phút cho phép người duyệt hoàn tác trạng thái giữa Đã duyệt và Đã từ chối theo cả hai chiều. Đặt 0 để tắt cả hai thao tác.';

  @override
  String get timerRequestsStatusChangeGracePeriodInvalid => 'Nhập số nguyên lớn hơn hoặc bằng 0 cho thời gian gia hạn hoàn tác trạng thái.';

  @override
  String get timerRequestsStatusChangeGracePeriodLabel => 'Thời gian gia hạn cho phép đổi giữa Đã duyệt và Đã từ chối (phút)';

  @override
  String get timerRequestsThresholdDescription => 'Chọn thời điểm mục bị thiếu cần gửi yêu cầu duyệt.';

  @override
  String get timerRequestsThresholdHelp => 'Các mục cũ hơn số ngày này phải gửi yêu cầu để được duyệt.';

  @override
  String get timerRequestsThresholdInvalid => 'Nhập số nguyên lớn hơn hoặc bằng 0.';

  @override
  String get timerRequestsThresholdLabel => 'Ngưỡng (ngày)';

  @override
  String get timerRequestsThresholdNoApproval => 'Không cần duyệt';

  @override
  String get timerRequestsThresholdNoApprovalHint => 'Có thể thêm mục bị thiếu trực tiếp mà không cần gửi yêu cầu.';

  @override
  String get timerRequestsThresholdTitle => 'Cài đặt ngưỡng yêu cầu';

  @override
  String get timerRequestsThresholdUpdated => 'Đã cập nhật ngưỡng yêu cầu.';

  @override
  String get timerRequestsTitle => 'Yêu cầu';

  @override
  String get timerResume => 'Tiếp tục';

  @override
  String get timerRunning => 'Đang chạy';

  @override
  String get timerRunningSessionNoDetails => 'Chưa liên kết danh mục hoặc nhiệm vụ';

  @override
  String get timerRunningSessionNoTitle => 'Phiên không có tiêu đề';

  @override
  String get timerSave => 'Lưu';

  @override
  String get timerSearchSessions => 'Tìm kiếm phiên...';

  @override
  String get timerSeeAll => 'Xem tất cả';

  @override
  String get timerSelectCategory => 'Chọn danh mục';

  @override
  String get timerSessionDeleted => 'Đã xóa phiên';

  @override
  String get timerSessionDescription => 'Mô tả';

  @override
  String get timerSessionExceeded => 'Phiên vượt ngưỡng';

  @override
  String get timerSessionExceededDescription => 'Phiên này đã vượt quá ngưỡng thời gian của không gian làm việc. Bạn có thể hủy phiên hoặc gửi yêu cầu để được duyệt.';

  @override
  String get timerSessionPauseSuccess => 'Đã tạm dừng phiên thành công.';

  @override
  String get timerSessionResumeSuccess => 'Đã tiếp tục phiên thành công.';

  @override
  String get timerSessionStopSuccess => 'Đã dừng phiên thành công.';

  @override
  String get timerSessionTitle => 'Tiêu đề phiên';

  @override
  String get timerSessionUpdated => 'Đã cập nhật phiên';

  @override
  String get timerSessionsUntilLong => 'Phiên trước khi nghỉ dài';

  @override
  String get timerShortBreak => 'Nghỉ ngắn';

  @override
  String get timerStart => 'Bắt đầu';

  @override
  String get timerStartTime => 'Thời gian bắt đầu';

  @override
  String get timerStatsPersonal => 'Cá nhân';

  @override
  String get timerStatsTitle => 'Thống kê';

  @override
  String get timerStatsWorkspace => 'Không gian làm việc';

  @override
  String get timerStop => 'Dừng';

  @override
  String get timerStopped => 'Đã dừng';

  @override
  String get timerStreak => 'Chuỗi ngày';

  @override
  String get timerSubmitAsRequest => 'Gửi yêu cầu';

  @override
  String get timerSubmitForApproval => 'Gửi duyệt';

  @override
  String get timerSubmitInfo => 'Gửi thông tin';

  @override
  String get timerTaskIdPlaceholder => 'Chọn nhiệm vụ';

  @override
  String get timerTaskPickerAllTasks => 'Tất cả nhiệm vụ';

  @override
  String get timerTaskPickerAssignedToMe => 'Giao cho tôi';

  @override
  String timerTaskPickerAssignees(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count người phụ trách',
      one: '$count người phụ trách',
      zero: 'Không có người phụ trách',
    );
    return '$_temp0';
  }

  @override
  String get timerTaskPickerNoMatchingTasks => 'Không tìm thấy nhiệm vụ phù hợp';

  @override
  String get timerTaskPickerNoTask => 'Không liên kết nhiệm vụ';

  @override
  String timerTaskPickerResultCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count nhiệm vụ',
      one: '$count nhiệm vụ',
      zero: 'Không có nhiệm vụ',
    );
    return '$_temp0';
  }

  @override
  String get timerTaskPickerSearch => 'Tìm kiếm nhiệm vụ';

  @override
  String get timerThisMonth => 'Tháng này';

  @override
  String get timerThisWeek => 'Tuần này';

  @override
  String timerThresholdWarning(int days) {
    return 'Các mục cũ hơn $days ngày cần được duyệt. Vui lòng thêm ít nhất một ảnh minh chứng trước khi gửi.';
  }

  @override
  String get timerThresholdWarningAll => 'Mọi mục bổ sung trong không gian làm việc này đều cần được duyệt. Vui lòng thêm ít nhất một ảnh minh chứng trước khi gửi.';

  @override
  String get timerTimeEditingRestricted => 'Chỉnh Sửa Thời Gian Bị Hạn Chế';

  @override
  String get timerTitle => 'Bấm giờ';

  @override
  String get timerOfflineUnavailable => 'Không khả dụng ngoại tuyến';

  @override
  String get timerToday => 'Hôm nay';

  @override
  String get timerTotalSessions => 'Tổng số phiên';

  @override
  String get timerUnknownDate => 'Ngày không xác định';

  @override
  String get timerViewSessionDetails => 'Chi tiết phiên';

  @override
  String get timerWorkSession => 'Phiên làm việc';

  @override
  String get voiceAttach => 'Đính kèm bản ghi';

  @override
  String get voiceMessage => 'Tin nhắn thoại';

  @override
  String get voicePause => 'Tạm dừng ghi âm';

  @override
  String get voicePaused => 'Đã tạm dừng ghi âm';

  @override
  String get voicePermission => 'Cho phép truy cập micrô để ghi âm.';

  @override
  String get voicePreview => 'Nghe lại';

  @override
  String get voiceRecord => 'Ghi âm';

  @override
  String get voiceRecording => 'Đang ghi âm';

  @override
  String get voiceRecordingError => 'Không thể ghi âm. Vui lòng thử lại.';

  @override
  String get voiceResume => 'Tiếp tục ghi âm';

  @override
  String get voiceRetake => 'Ghi âm lại';

  @override
  String get voiceSendNow => 'Gửi ngay';

  @override
  String get voiceStop => 'Dừng';

  @override
  String get workspaceAllHidden => 'Các không gian làm việc của bạn đã bị ẩn. Hiện lại một không gian để tiếp tục.';

  @override
  String get workspaceAvatarPickerDescription => 'Chọn nơi lấy ảnh đại diện mới cho không gian làm việc.';

  @override
  String get workspaceCreateCancel => 'Hủy';

  @override
  String get workspaceCreateDescription => 'Tạo một không gian mới cho dự án, thói quen, tài chính và nhiều hơn nữa.';

  @override
  String get workspaceCreateError => 'Không thể tạo không gian làm việc';

  @override
  String workspaceCreateLimitInfo(int current, int limit) {
    return '$current / $limit không gian làm việc đã dùng';
  }

  @override
  String get workspaceCreateLimitReached => 'Bạn đã đạt giới hạn không gian làm việc';

  @override
  String get workspaceCreateNameHint => 'Tên không gian làm việc';

  @override
  String get workspaceCreateNameRequired => 'Vui lòng nhập tên không gian làm việc';

  @override
  String get workspaceCreateNew => 'Tạo mới';

  @override
  String get workspaceCreatePrompt => 'Tạo không gian làm việc đầu tiên để bắt đầu';

  @override
  String get workspaceCreateSubmit => 'Tạo không gian làm việc';

  @override
  String get workspaceCreateSuccess => 'Đã tạo không gian làm việc.';

  @override
  String get workspaceCreateSuccessAvatarWarning => 'Đã tạo không gian làm việc, nhưng ảnh đại diện không tải lên được.';

  @override
  String get workspaceCreateTitle => 'Tạo không gian làm việc';

  @override
  String get workspaceCurrentBadge => 'Hiện tại';

  @override
  String get workspaceDefaultBadge => 'Mặc định';

  @override
  String get workspaceDefaultPickerTitle => 'Không gian mặc định';

  @override
  String get workspaceHiddenDescription => 'Chỉ bạn thấy danh sách này. Ẩn không thay đổi tư cách thành viên hay thông báo.';

  @override
  String get workspaceHiddenEmpty => 'Không có không gian làm việc đã ẩn';

  @override
  String get workspaceHiddenLoadError => 'Không thể tải tùy chọn hiển thị. Các lựa chọn ẩn đã lưu được giữ lại.';

  @override
  String get workspaceManageTitle => 'Quản lý không gian làm việc';

  @override
  String get workspaceVisibleTitle => 'Không gian làm việc đang hiện';

  @override
  String get workspaceHiddenCurrentToast => 'Đã ẩn không gian làm việc và chuyển sang một không gian đang hiện khác.';

  @override
  String get workspaceHiddenLastToast => 'Tất cả không gian làm việc đã bị ẩn. Hãy hiện một không gian để tiếp tục.';

  @override
  String get workspaceHiddenTitle => 'Không gian làm việc đã ẩn';

  @override
  String get workspaceHiddenUpdateError => 'Không thể lưu thay đổi. Hãy thử lại khi có kết nối.';

  @override
  String get workspaceHideAction => 'Ẩn';

  @override
  String get workspacePersonalBadge => 'Cá nhân';

  @override
  String get workspacePersonalSection => 'Cá nhân';

  @override
  String get workspacePickerClose => 'Đóng danh sách không gian làm việc';

  @override
  String get workspacePickerSearchHint => 'Tìm không gian làm việc';

  @override
  String get workspacePickerTitle => 'Không gian làm việc';

  @override
  String get workspaceRestoreAction => 'Hiện lại';

  @override
  String get workspaceSelectEmpty => 'Không tìm thấy không gian làm việc';

  @override
  String get workspaceSelectError => 'Không thể chuyển không gian làm việc';

  @override
  String get workspaceSelectTitle => 'Chọn không gian làm việc';

  @override
  String get workspaceSystemBadge => 'Hệ thống';

  @override
  String get workspaceSystemSection => 'Nội bộ';

  @override
  String get workspaceTeamSection => 'Nhóm làm việc';

  @override
  String get commonCopyDiagnostics => 'Sao chép thông tin gỡ lỗi';

  @override
  String get profileMediaInvalidImage => 'Chọn ảnh JPEG, PNG, WebP hoặc GIF hợp lệ trong giới hạn kích thước.';

  @override
  String get profileMediaImageTooLarge => 'Ảnh quá lớn. Hãy chọn ảnh nhỏ hơn.';

  @override
  String get profileMediaNotAuthorized => 'Bạn chưa được phép tải ảnh này lên. Kiểm tra tài khoản và quyền truy cập trước khi thử lại.';

  @override
  String get profileMediaConflict => 'Hồ sơ đã thay đổi trong lúc tải lên. Hãy chọn lại ảnh.';

  @override
  String get profileMediaRateLimit => 'Đã đạt giới hạn tải lên. Hãy chờ trước khi chọn lại ảnh.';

  @override
  String profileMediaRateLimitWait(int seconds) {
    return 'Đã đạt giới hạn tải lên. Hãy chờ $seconds giây trước khi thử lại.';
  }

  @override
  String get profileMediaUnavailable => 'Tạm thời không thể tải ảnh lên. Hãy chọn lại ảnh và thử sau.';

  @override
  String get profileMediaInvalidReceipt => 'Không thể xác nhận lượt tải lên. Hãy chọn lại ảnh; lượt tải này chưa được xác nhận hoàn tất.';

  @override
  String get profileMediaFileUnavailable => 'Ảnh đã chọn không còn khả dụng. Hãy chọn ảnh khác.';

  @override
  String get profileMediaRecoveryTitle => 'Không thể cập nhật ảnh hồ sơ';

  @override
  String get profileMediaSelectAgain => 'Chọn lại ảnh';

  @override
  String get profileMediaDismiss => 'Đóng';

  @override
  String get calendarTimelineZoom => 'Thu phóng dòng thời gian';

  @override
  String get calendarZoomIn => 'Phóng to';

  @override
  String get calendarZoomOut => 'Thu nhỏ';

  @override
  String get calendarZoomReset => 'Đặt lại';

  @override
  String get settingsLinkBrowser => 'Mở liên kết bằng';

  @override
  String get settingsLinkBrowserDescription => 'Chọn trình duyệt cho liên kết web. Liên kết đăng nhập và cập nhật ứng dụng giữ cách xử lý cần thiết.';

  @override
  String get settingsLinkBrowserBuiltIn => 'Trình duyệt tích hợp';

  @override
  String get settingsLinkBrowserExternal => 'Trình duyệt mặc định';

  @override
  String get settingsLinkBrowserError => 'Không thể tải hoặc lưu tùy chọn trình duyệt. Nhấn để thử lại.';

  @override
  String get settingsLinkOpenError => 'Không thể mở liên kết này. Vui lòng thử lại.';

  @override
  String get assistantPersonalityTitle => 'Tính cách';

  @override
  String get assistantPersonalityName => 'Tên trợ lý';

  @override
  String get assistantPersonalityNameRequired => 'Nhập tên trợ lý';

  @override
  String get assistantPersonalityTone => 'Giọng điệu';

  @override
  String get assistantPersonalityVerbosity => 'Độ dài trả lời';

  @override
  String get assistantPersonalityDescription => 'Tính cách';

  @override
  String get assistantPersonalityBoundaries => 'Giới hạn';

  @override
  String get assistantPersonalityBalanced => 'Cân bằng';

  @override
  String get assistantPersonalityWarm => 'Ấm áp';

  @override
  String get assistantPersonalityFriendly => 'Thân thiện';

  @override
  String get assistantPersonalityCasual => 'Thoải mái';

  @override
  String get assistantPersonalityFormal => 'Trang trọng';

  @override
  String get assistantPersonalityPlayful => 'Vui vẻ';

  @override
  String get assistantPersonalityProfessional => 'Chuyên nghiệp';

  @override
  String get assistantPersonalityThorough => 'Đầy đủ';

  @override
  String get assistantPersonalityConcise => 'Súc tích';

  @override
  String get assistantPersonalityBrief => 'Ngắn gọn';

  @override
  String get assistantPersonalityDetailed => 'Chi tiết';

  @override
  String get assistantMemoryTitle => 'Bộ nhớ';

  @override
  String get assistantMemoryCollection => 'Lưu ký ức';

  @override
  String get assistantMemoryWorkspaceScope => 'Bộ nhớ của bạn trong không gian làm việc này';

  @override
  String get assistantMemoryProductDisabled => 'Tính năng lưu ký ức của Mira đang tắt trong cài đặt sản phẩm.';

  @override
  String get assistantMemoryEmpty => 'Chưa có ký ức được lưu';

  @override
  String get assistantMemoryDeleteTitle => 'Xóa ký ức?';

  @override
  String get assistantMemoryDeleteDescription => 'Xóa ký ức đã lưu này khỏi bộ nhớ không gian làm việc của bạn.';

  @override
  String get assistantMemoryExport => 'Xuất ký ức';

  @override
  String get assistantPersonalSettingsError => 'Không thể hoàn tất thay đổi. Hãy thử lại.';

  @override
  String get assistantRenameLabel => 'Tên trợ lý';

  @override
  String get assistantRenameError => 'Không thể cập nhật tên. Bản nháp vẫn được giữ; hãy thử lại.';

  @override
  String get assistantSettingsRefreshFailed => 'Cài đặt đã được lưu nhưng chưa thể cập nhật tại đây. Mở lại cài đặt trợ lý để thử lại.';

  @override
  String get assistantMemoryEditTitle => 'Chỉnh sửa bộ nhớ';

  @override
  String get assistantMemoryEditText => 'Nội dung bộ nhớ';

  @override
  String get assistantMemoryLatest => 'Phiên bản đang lưu';

  @override
  String get assistantMemoryEditConflict => 'Bộ nhớ này đã thay đổi. Xem phiên bản mới nhất trước khi lưu thay đổi của bạn.';

  @override
  String get assistantMemoryEditDenied => 'Bạn không còn quyền truy cập bộ nhớ này.';

  @override
  String get assistantMemoryEditMissing => 'Bộ nhớ này không còn khả dụng.';

  @override
  String get assistantMemoryEditAuditWarning => 'Thay đổi đã được lưu, nhưng chưa thể xác nhận bản ghi hoạt động. Không cần lưu lại.';

  @override
  String get assistantMemoryReviewLatest => 'Xem phiên bản mới nhất';

  @override
  String get assistantMemorySaveChanges => 'Lưu thay đổi của tôi';

  @override
  String get notificationsReadCleanupUnavailable => 'Đã đánh dấu là đã đọc. Không thể xóa một số thông báo hệ thống.';

  @override
  String get notificationsReadRefreshUnavailable => 'Không thể làm mới. Kéo xuống để thử lại.';

  @override
  String get notificationsReadError => 'Không thể đánh dấu là đã đọc. Hãy thử lại.';

  @override
  String get notesLocalAiTitle => 'Tóm tắt trên thiết bị';

  @override
  String get notesLocalAiDescription => 'Dùng mô hình đã cài để tóm tắt ngắn trên thiết bị. Xem lại trước khi thêm vào ghi chú. Nội dung không được gửi tới dịch vụ AI.';

  @override
  String get notesLocalAiModel => 'Mô hình đã cài';

  @override
  String get notesLocalAiMissingModel => 'Hãy cài hoặc nhập mô hình này trong cài đặt Mira trước.';

  @override
  String get notesLocalAiUnsupported => 'Thiết bị này không hỗ trợ suy luận tại chỗ.';

  @override
  String get notesLocalAiInput => 'Chọn ghi chú có nội dung và tối đa 5.000 ký tự.';

  @override
  String get notesLocalAiEngine => 'Không thể tạo tóm tắt tại chỗ. Không có dịch vụ từ xa nào được sử dụng.';

  @override
  String get notesLocalAiSaveError => 'Không thể xác nhận thêm tóm tắt. Kiểm tra ghi chú trước khi lưu lại.';

  @override
  String get notesLocalAiStop => 'Dừng';

  @override
  String get notesLocalAiGenerate => 'Tạo trên thiết bị';

  @override
  String get notesLocalAiAppend => 'Thêm tóm tắt';

  @override
  String get notesLocalAiDiscard => 'Bỏ bản xem trước';

  @override
  String get assistantNewChatConfirmationTitle => 'Kiểm tra lịch sử trò chuyện';

  @override
  String get assistantNewChatConfirmationDescription => 'Cuộc trò chuyện trước có thể đã được lưu, nhưng ứng dụng chưa thể xác nhận. Hãy kiểm tra lịch sử trò chuyện trước khi bắt đầu cuộc trò chuyện mới. Việc bắt đầu cuộc trò chuyện mới không gửi lại yêu cầu trước và có thể tạo một cuộc trò chuyện riêng.';

  @override
  String get assistantNewChatInspectHistory => 'Xem lịch sử';

  @override
  String get assistantNewChatConfirmCreation => 'Bắt đầu cuộc trò chuyện mới';

  @override
  String get assistantCreationHoldBannerMessage => 'Cuộc trò chuyện gần nhất của bạn có thể chưa được lưu. Bắt đầu cuộc trò chuyện mới sẽ không thử lại cuộc trò chuyện đó và có thể tạo một cuộc trò chuyện riêng.';

  @override
  String get assistantCreationHoldDismiss => 'Đóng';

  @override
  String get assistantNewChatResetDenied => 'Chưa bắt đầu cuộc trò chuyện mới. Bản nháp của bạn được giữ lại. Hãy kiểm tra lịch sử trò chuyện trước khi chọn thao tác khác.';

  @override
  String get assistantNewChatResetUncertain => 'Chưa thể xác nhận việc đặt lại. Bản nháp của bạn được giữ lại. Hãy kiểm tra lịch sử trò chuyện; ứng dụng sẽ không tự động thử lại.';

  @override
  String get assistantNewChatResetStale => 'Cuộc trò chuyện hoặc bản nháp đã thay đổi. Bản nháp của bạn được giữ lại. Hãy kiểm tra lịch sử trò chuyện trước khi bắt đầu cuộc trò chuyện khác.';

  @override
  String get assistantNewChatResetCleanupFailed => 'Việc đặt lại cuộc trò chuyện mới đã được lưu, nhưng chưa thể hoàn tất màn hình này. Hãy kiểm tra lịch sử trò chuyện; ứng dụng sẽ không tự động đặt lại lần nữa.';

  @override
  String get assistantNewChatResetCommittedStale => 'Việc đặt lại đã được lưu cho ngữ cảnh trước, nhưng màn hình này đã thay đổi. Bản nháp của bạn được giữ lại. Hãy kiểm tra lịch sử trò chuyện; ứng dụng sẽ không tự động thử lại.';

  @override
  String get assistantSettingsSelectionDenied => 'Bạn không thể thay đổi cài đặt cuộc trò chuyện này. Cài đặt trước đó và bản nháp được giữ lại.';

  @override
  String get assistantSettingsSelectionUnconfirmed => 'Không thể xác nhận cài đặt cuộc trò chuyện. Bản nháp được giữ lại. Hãy kiểm tra cài đặt cuộc trò chuyện trước khi chọn lại.';

  @override
  String assistantSettingInfo(String setting) {
    return 'Thông tin về $setting';
  }

  @override
  String get assistantPreviewPlay => 'Phát bản xem trước';

  @override
  String get assistantPreviewPause => 'Tạm dừng bản xem trước';

  @override
  String get feedbackTitle => 'Gửi phản hồi';

  @override
  String get feedbackSubject => 'Tiêu đề';

  @override
  String get feedbackDetails => 'Chi tiết';

  @override
  String get feedbackAttach => 'Đính kèm ảnh';

  @override
  String get feedbackMediaSelected => 'Đã đính kèm ảnh';

  @override
  String get feedbackRemoveMedia => 'Xóa ảnh đính kèm';

  @override
  String get feedbackMediaLimit => 'Chọn một ảnh PNG, JPEG hoặc WebP tối đa 2 MB.';

  @override
  String get feedbackSend => 'Gửi phản hồi';

  @override
  String get feedbackSending => 'Đang gửi…';

  @override
  String get feedbackSent => 'Đã nhận phản hồi. Mã xác nhận:';

  @override
  String get feedbackFailure => 'Chưa thể xác nhận phản hồi. Giữ màn hình này và kiểm tra mã xác nhận ban đầu trước khi thử lại.';

  @override
  String get feedbackVerification => 'Hoàn tất kiểm tra bảo mật để gửi phản hồi.';

  @override
  String get feedbackLimited => 'Đã đạt giới hạn phản hồi. Vui lòng thử lại sau.';

  @override
  String get feedbackPending => 'Một lần gửi trước chưa được xác nhận. Kiểm tra mã ban đầu; chưa có mã xác nhận không có nghĩa là gửi thất bại.';

  @override
  String get feedbackCheckReceipt => 'Kiểm tra mã ban đầu';

  @override
  String get feedbackRetry => 'Gửi lại cùng phản hồi';

  @override
  String get feedbackEditRejected => 'Sửa phản hồi bị từ chối';

  @override
  String get feedbackSubjectRequired => 'Nhập tiêu đề từ 1–160 ký tự.';

  @override
  String get feedbackDetailsRequired => 'Nhập chi tiết từ 1–8000 ký tự.';

  @override
  String get profileMediaNetworkError => 'Không thể kết nối. Kiểm tra kết nối và thử lại.';

  @override
  String get profileMediaUploadExpired => 'Liên kết tải lên đã hết hạn hoặc không hợp lệ. Hãy chọn lại ảnh.';

  @override
  String get settingsNativeVerificationFailed => 'Không thể xác minh thiết bị này. Hãy kiểm tra kết nối và thử lại.';

  @override
  String get settingsTimezonePickerAll => 'Tất cả múi giờ';

  @override
  String get settingsTimezonePickerAutoPersonal => 'Dùng múi giờ của không gian làm việc, hoặc của thiết bị này nếu không gian làm việc chưa đặt.';

  @override
  String get settingsTimezonePickerAutoWorkspace => 'Thành viên chưa đặt múi giờ cá nhân sẽ dùng múi giờ thiết bị của họ.';

  @override
  String settingsTimezonePickerAutoResolved(String timezone) {
    return 'Hiện tại: $timezone.';
  }

  @override
  String get settingsTimezonePickerCurrent => 'Đang dùng';

  @override
  String settingsTimezonePickerEmpty(String query) {
    return 'Không có múi giờ nào khớp với “$query”.';
  }

  @override
  String get settingsTimezonePickerSearchHint => 'Tìm thành phố, khu vực hoặc độ lệch GMT';

  @override
  String get settingsAppsGroup => 'Ứng dụng';

  @override
  String get settingsSearchPlaceholder => 'Tìm trong cài đặt';

  @override
  String settingsSearchNoResults(String query) {
    return 'Không có cài đặt nào khớp với “$query”.';
  }

  @override
  String settingsSearchResults(int count) {
    return '$count kết quả';
  }

  @override
  String get settingsAppOfflineData => 'Dữ liệu ngoại tuyến';

  @override
  String get settingsAppOfflineDataDescription => 'Chuẩn bị và xem dữ liệu thiết bị này lưu ngoại tuyến';

  @override
  String get settingsAppWeekGroup => 'Tuần';

  @override
  String get settingsAppConnectionsGroup => 'Lịch đã kết nối';

  @override
  String get settingsAppPrivacyGroup => 'Quyền riêng tư';

  @override
  String get settingsAppFocusGroup => 'Tập trung';

  @override
  String get settingsAppRequestsGroup => 'Yêu cầu';

  @override
  String settingsPomodoroSummary(int focus, int shortBreak) {
    return 'Tập trung $focus phút · nghỉ $shortBreak phút';
  }

  @override
  String settingsRequestThresholdSummary(int days) {
    String _temp0 = intl.Intl.pluralLogic(
      days,
      locale: localeName,
      other: 'Mục cũ hơn $days ngày cần phê duyệt',
      zero: 'Mọi mục bị bỏ lỡ đều cần phê duyệt',
    );
    return '$_temp0';
  }

  @override
  String settingsFirstDaySummary(String day) {
    return 'Ngày đầu tuần: $day';
  }

  @override
  String get settingsMailSummary => 'Hộp thư, cách đọc và thao tác vuốt';

  @override
  String get settingsAssistantSummary => 'Tính cách, bộ nhớ và mô hình trên thiết bị';

  @override
  String get settingsTimeZoneGroup => 'Múi giờ';

  @override
  String settingsAppSettingsFor(String app) {
    return 'Cài đặt $app';
  }

  @override
  String get settingsApprovalThreshold => 'Ngưỡng phê duyệt';

  @override
  String get settingsPomodoroTitle => 'Pomodoro';

  @override
  String get settingsRequireApproval => 'Yêu cầu phê duyệt';

  @override
  String get settingsApprovalOlderThan => 'Với mục cũ hơn';

  @override
  String get settingsDaysUnit => 'ngày';

  @override
  String get settingsStatusChangeWindow => 'Thời gian đổi trạng thái';

  @override
  String get settingsFooterDevice => 'Lưu trên thiết bị này.';

  @override
  String get settingsFooterFirstDay => 'Lưu vào tài khoản của bạn trên mọi thiết bị. Tự động dùng mặc định của không gian làm việc.';

  @override
  String get settingsFooterWorkspace => 'Áp dụng cho mọi người trong không gian làm việc này.';

  @override
  String get settingsFooterCalendarAccounts => 'Các tài khoản lịch đã kết nối với không gian làm việc này.';

  @override
  String get settingsFooterOffline => 'Dữ liệu lưu trên thiết bị này để dùng ngoại tuyến.';

  @override
  String get settingsFinanceAmountsShown => 'Đang hiện số tiền';

  @override
  String get settingsFinanceAmountsHidden => 'Đang ẩn số tiền';

  @override
  String get settingsSearchBrowserTerm => 'trình duyệt';

  @override
  String get profilePhoto => 'Ảnh đại diện';

  @override
  String get profileCoverBanner => 'Ảnh bìa';

  @override
  String get profileMediaSet => 'Đã đặt';

  @override
  String get assistantSubmitSuccess => 'Đã gửi thành công';

  @override
  String get offlineDownloadsPaused => 'Đã tạm dừng tải xuống. Bạn vẫn có thể dùng dữ liệu đã lưu. Ứng dụng sẽ thử lại trong nền.';

  @override
  String get offlineDownloadsRetryLimit => 'Hiện vẫn chưa thể tải xuống. Hãy thử lại sau; bạn vẫn có thể dùng dữ liệu đã lưu.';

  @override
  String get mailSettingsReadOnly => 'Cài đặt đã lưu ở chế độ chỉ đọc cho đến khi xác minh được quyền truy cập.';

  @override
  String get calendarSettingsError => 'Không thể tải hoặc lưu tùy chọn lịch. Hãy thử lại khi có mạng.';

  @override
  String get assistantReactionCelebrate => 'Chúc mừng';

  @override
  String get assistantReactionInsightful => 'Hữu ích';

  @override
  String get assistantReactionLabel => 'Cảm xúc';

  @override
  String get assistantReactionLike => 'Thích';

  @override
  String get assistantReactionLove => 'Yêu thích';

  @override
  String get assistantReactionUnconfirmed => 'Chưa thể xác nhận cảm xúc. Hãy làm mới cảm xúc để đối soát an toàn.';

  @override
  String get assistantReactionUnavailable => 'Hiện chưa thể cập nhật cảm xúc. Vui lòng thử lại.';

  @override
  String get assistantRefreshReactions => 'Làm mới cảm xúc';

  @override
  String get assistantReplyMessageAction => 'Trả lời';

  @override
  String get assistantReplyUnavailable => 'Không tìm thấy tin nhắn gốc';

  @override
  String get assistantThemeAdvanced => 'Nâng cao';

  @override
  String get assistantThemeBackground => 'Màu nền';

  @override
  String get assistantThemeBackgroundStyle => 'Kiểu nền';

  @override
  String get assistantThemeCustom => 'Tùy chỉnh';

  @override
  String get assistantThemeDeviceScope => 'Áp dụng cho các cuộc trò chuyện Trợ lý của bạn trên thiết bị này, trong mọi không gian làm việc.';

  @override
  String get assistantThemeIntensity => 'Cường độ màu nền';

  @override
  String get assistantThemeLoading => 'Đang tải giao diện…';

  @override
  String get assistantThemeMessages => 'Màu tin nhắn';

  @override
  String get assistantThemeOmbre => 'Chuyển màu mềm';

  @override
  String get assistantThemePreset => 'Mẫu giao diện';

  @override
  String get assistantThemePreview => 'Xem trước giao diện trò chuyện';

  @override
  String get assistantThemePreviewAssistant => 'Hãy dành thời gian cho những điều quan trọng.';

  @override
  String get assistantThemePreviewUser => 'Giúp tôi lên kế hoạch cho một ngày tập trung.';

  @override
  String get assistantThemeReset => 'Đặt lại giao diện';

  @override
  String get assistantThemeRetry => 'Thử lại';

  @override
  String get assistantThemeSaving => 'Đang lưu giao diện…';

  @override
  String get assistantThemeStorageError => 'Không thể lưu hoặc tải giao diện trên thiết bị này.';

  @override
  String get assistantThemeText => 'Màu chữ';

  @override
  String get assistantThemeTitle => 'Giao diện trò chuyện';

  @override
  String get assistantReplyPending => 'Tin nhắn trước vẫn chưa được xác nhận. Hãy bỏ trích dẫn này và thử lại tin nhắn trước.';

  @override
  String get assistantReplyLiveUnavailable => 'Không thể trả lời trích dẫn khi Live đang kết nối. Hãy kết thúc cuộc gọi hoặc hủy trích dẫn trước khi gửi.';

  @override
  String get assistantReplyChangedBeforeSend => 'Trích dẫn đã thay đổi trước khi gửi. Bản nháp vẫn được giữ lại. Hãy kiểm tra rồi gửi lại.';

  @override
  String get assistantLiveSendRefused => 'Live chưa tiếp nhận tin nhắn này. Bản nháp vẫn được giữ lại. Hãy kiểm tra kết nối trước khi thử lại.';

  @override
  String get assistantLiveSendUnknown => 'Chưa rõ tin nhắn Live đã được gửi hay chưa. Bản nháp vẫn được giữ lại. Hãy kiểm tra cuộc trò chuyện trước khi gửi lại để tránh trùng lặp.';

  @override
  String get inputPlaceholderAddress => 'VD: 12 Nguyễn Huệ, Quận 1';

  @override
  String get inputPlaceholderAssistantBoundaries => 'VD: Hỏi trước khi thay đổi hoặc xóa dữ liệu của tôi';

  @override
  String get inputPlaceholderAssistantMemory => 'VD: Trả lời ngắn';

  @override
  String get inputPlaceholderAssistantName => 'VD: Mira';

  @override
  String get inputPlaceholderAssistantPersonality => 'VD: Kiên nhẫn, tò mò và thực tế';

  @override
  String get inputPlaceholderAssistantTone => 'VD: Thân thiện và chuyên nghiệp';

  @override
  String get inputPlaceholderAssistantVerbosity => 'VD: Trả lời ngắn gọn với các chi tiết chính';

  @override
  String get inputPlaceholderCmsCollectionDescription => 'Mô tả nội dung của bộ sưu tập này';

  @override
  String get inputPlaceholderCmsCollectionTitle => 'VD: Hướng dẫn sản phẩm';

  @override
  String get inputPlaceholderCmsCollectionType => 'VD: article';

  @override
  String get inputPlaceholderCmsEntryTitle => 'VD: Bắt đầu sử dụng không gian làm việc';

  @override
  String get inputPlaceholderCmsSlug => 'VD: huong-dan-bat-dau';

  @override
  String get inputPlaceholderCmsSubtitle => 'Viết một dòng ngắn giới thiệu bài viết';

  @override
  String get inputPlaceholderCmsSummary => 'Tóm tắt những ý chính cho người đọc';

  @override
  String get inputPlaceholderComment => 'Viết bình luận của bạn tại đây';

  @override
  String get inputPlaceholderCourseDescription => 'Mô tả những gì người học sẽ đạt được';

  @override
  String get inputPlaceholderCourseName => 'VD: Tiếng Anh hằng ngày';

  @override
  String get inputPlaceholderDate => 'Nhấn để chọn ngày';

  @override
  String get inputPlaceholderDays => 'VD: 2';

  @override
  String get inputPlaceholderDisplayName => 'VD: Linh';

  @override
  String get inputPlaceholderDocumentName => 'VD: Kế hoạch hằng tuần';

  @override
  String get inputPlaceholderEmailConfirmation => 'Nhập email của tài khoản để xác nhận';

  @override
  String get inputPlaceholderFeedback => 'Mô tả điều đã xảy ra và những gì có thể cải thiện';

  @override
  String get inputPlaceholderFieldKey => 'VD: luong_nuoc';

  @override
  String get inputPlaceholderFieldLabel => 'VD: Lượng nước uống';

  @override
  String get inputPlaceholderFieldUnit => 'VD: ml, km hoặc phút';

  @override
  String get inputPlaceholderFlashcardBack => 'VD: Paris';

  @override
  String get inputPlaceholderFlashcardFront => 'VD: Thủ đô của Pháp là gì?';

  @override
  String get inputPlaceholderFullName => 'VD: Nguyễn Minh Linh';

  @override
  String get inputPlaceholderHabitDescription => 'Mô tả cách bạn sẽ thực hiện thói quen này';

  @override
  String get inputPlaceholderHabitName => 'VD: Uống nước';

  @override
  String get inputPlaceholderInventoryManufacturer => 'VD: Acme';

  @override
  String get inputPlaceholderInventoryName => 'VD: Đồ dùng văn phòng';

  @override
  String get inputPlaceholderLinkText => 'VD: Sổ tay dự án';

  @override
  String get inputPlaceholderLinkUrl => 'https://example.com';

  @override
  String get inputPlaceholderListingTitle => 'VD: Sổ tay thủ công';

  @override
  String get inputPlaceholderMailCalendarUrl => 'Dán liên kết sự kiện Google Calendar';

  @override
  String get inputPlaceholderMailDescription => 'Mô tả những thư cần được xếp vào đây';

  @override
  String get inputPlaceholderMailDraftInstructions => 'VD: Viết thư hỏi thăm thân thiện sau cuộc họp';

  @override
  String get inputPlaceholderMailLabelInstructions => 'VD: Áp dụng cho hóa đơn và biên nhận thanh toán';

  @override
  String get inputPlaceholderMailName => 'VD: Hỗ trợ khách hàng';

  @override
  String get inputPlaceholderMailSubject => 'VD: Trao đổi sau cuộc họp';

  @override
  String get inputPlaceholderMeetingName => 'VD: Họp nhóm hằng tuần';

  @override
  String get inputPlaceholderNote => 'Thêm chi tiết bạn muốn ghi nhớ';

  @override
  String get inputPlaceholderPassphrase => 'Nhập ít nhất 8 ký tự';

  @override
  String get inputPlaceholderPassphraseConfirmation => 'Nhập lại cụm mật khẩu vừa nhập';

  @override
  String get inputPlaceholderPassphraseUnlock => 'Nhập cụm mật khẩu của ghi chú này';

  @override
  String get inputPlaceholderPassword => 'Sử dụng 12–72 ký tự';

  @override
  String get inputPlaceholderPhone => 'VD: +84 912 345 678';

  @override
  String get inputPlaceholderPin => 'Nhập mã PIN gồm 6 chữ số';

  @override
  String get inputPlaceholderPinConfirmation => 'Nhập lại mã PIN gồm 6 chữ số vừa nhập';

  @override
  String get inputPlaceholderPrice => 'VD: 150000';

  @override
  String get inputPlaceholderQuantity => 'VD: 10';

  @override
  String get inputPlaceholderQuizExplanation => 'Giải thích vì sao đáp án này đúng hoặc sai';

  @override
  String get inputPlaceholderQuizOption => 'VD: Paris';

  @override
  String get inputPlaceholderQuizQuestion => 'VD: Thủ đô của Pháp là gì?';

  @override
  String get inputPlaceholderQuizSetName => 'VD: Thủ đô các nước';

  @override
  String get inputPlaceholderRejectionReason => 'Giải thích những gì cần thay đổi';

  @override
  String get inputPlaceholderSaleTitle => 'VD: Đơn hàng đồ dùng văn phòng';

  @override
  String get inputPlaceholderSharedMessage => 'Chỉnh sửa tin nhắn bạn muốn chia sẻ';

  @override
  String get inputPlaceholderStorefrontCurrency => 'VD: VND';

  @override
  String get inputPlaceholderStorefrontDescription => 'Mô tả những gì khách hàng có thể tìm thấy tại đây';

  @override
  String get inputPlaceholderStorefrontName => 'VD: Văn phòng phẩm Linh';

  @override
  String get inputPlaceholderStorefrontSearch => 'Tìm theo tên cửa hàng';

  @override
  String get inputPlaceholderStorefrontSlug => 'VD: van-phong-pham-linh';

  @override
  String get inputPlaceholderTableCell => 'Nhập nội dung ô';

  @override
  String get inputPlaceholderTargetValue => 'VD: 2000';

  @override
  String get inputPlaceholderTimeDescription => 'Mô tả công việc bạn đã thực hiện';

  @override
  String get inputPlaceholderTimeTitle => 'VD: Chuẩn bị đề xuất dự án';

  @override
  String get inputPlaceholderUpdate => 'Chia sẻ tiến độ, quyết định hoặc bước tiếp theo';

  @override
  String get inputPlaceholderUserId => 'Dán ID người dùng';

  @override
  String get inputPlaceholderUsername => 'VD: minh_linh';

  @override
  String get inputPlaceholderWorkoutExercise => 'VD: Squat';

  @override
  String get inputPlaceholderWorkoutReps => 'VD: 12';

  @override
  String get inputPlaceholderWorkoutSets => 'VD: 3';

  @override
  String get inputPlaceholderWorkoutWeight => 'VD: 20';

  @override
  String get mailSenderNamePlaceholder => 'Ví dụ: Nguyễn Minh An';

  @override
  String get mailSignaturePlaceholder => 'Ví dụ: Trân trọng,\nNguyễn Minh An\nNhóm Sản phẩm';

  @override
  String get mailDraftInstructionsPlaceholder => 'Ví dụ: Trả lời ngắn gọn, thân thiện. Ký tên bằng tên của tôi.';

  @override
  String get mailForwardToPlaceholder => 'ten@example.com';

  @override
  String get feedbackSubjectPlaceholder => 'Ví dụ: Lịch không đồng bộ khi dùng Wi-Fi';

  @override
  String get feedbackDetailsPlaceholder => 'Chuyện gì đã xảy ra, bạn mong đợi điều gì và các bước để tái hiện.';

  @override
  String settingsWorkspaceCountValue(int count) {
    return '$count không gian';
  }

  @override
  String get offlineStoredOnDevice => 'Lưu trên thiết bị này';

  @override
  String get offlineStorageUsed => 'Dung lượng đã dùng';

  @override
  String offlineQueuedChanges(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count thay đổi đang chờ đồng bộ',
      zero: 'Không có thay đổi nào chờ đồng bộ',
    );
    return '$_temp0';
  }

  @override
  String offlineCollectionSummary(int items, String size, String time) {
    return '$items mục · $size · Cập nhật $time';
  }

  @override
  String get offlineManageData => 'Quản lý dữ liệu';

  @override
  String get offlineEvictRowDescription => 'Giải phóng dung lượng. Dữ liệu sẽ được tải lại khi bạn trực tuyến.';

  @override
  String get offlineTechnicalDetails => 'Chi tiết kỹ thuật';

  @override
  String get offlineWaitingWifi => 'Đang chờ Wi-Fi';

  @override
  String offlineWaitingRetry(String time) {
    return 'Chờ thử lại lúc $time';
  }

  @override
  String get offlineStatusPreparing => 'Đang chuẩn bị';

  @override
  String get offlineStatusReady => 'Sẵn sàng ngoại tuyến';

  @override
  String get offlineStatusNeverSynced => 'Chưa đồng bộ';

  @override
  String offlineStatusLastSynced(String time) {
    return 'Đồng bộ lần cuối: $time';
  }

  @override
  String offlineStatusSummary(int ready, int total) {
    return '$ready / $total ứng dụng sẵn sàng ngoại tuyến';
  }

  @override
  String get mailSettingsReadingGroup => 'Đọc thư';

  @override
  String get mailSettingsComposeGroup => 'Người gửi và chữ ký';

  @override
  String get mailSettingsAiGroup => 'Bản nháp AI';

  @override
  String get mailSettingsDeliveryGroup => 'Gửi và chuyển tiếp';

  @override
  String get mailSettingsGroupPermissions => 'Quyền của nhóm';

  @override
  String get mailSettingsOrganizeGroup => 'Sắp xếp';

  @override
  String get mailSenderNameHelper => 'Người nhận thấy tên này bên cạnh địa chỉ của bạn.';

  @override
  String get mailSignatureHelper => 'Được thêm vào cuối thư mới và thư trả lời.';

  @override
  String get mailAutoDraftDescription => 'Chuẩn bị sẵn bản nháp trả lời để bạn xem lại trước khi gửi.';

  @override
  String get mailDraftInstructions => 'Hướng dẫn soạn nháp';

  @override
  String get mailDraftInstructionsHelper => 'Cho trợ lý biết cách viết bản nháp trả lời của bạn.';

  @override
  String get feedbackIntro => 'Hãy cho chúng tôi biết điều gì ổn và điều gì chưa ổn. Chỉ đội ngũ Tuturuuu đọc góp ý của bạn.';

  @override
  String get feedbackYourFeedback => 'Góp ý của bạn';

  @override
  String get feedbackDetailsHelper => 'Không ghi mật khẩu hoặc thông tin bí mật khác.';

  @override
  String get feedbackScreenshotGroup => 'Ảnh chụp màn hình (không bắt buộc)';

  @override
  String get feedbackAttachDescription => 'PNG, JPEG hoặc WebP, tối đa 2 MB';

  @override
  String workspacePickerCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count không gian làm việc',
    );
    return '$_temp0';
  }

  @override
  String get workspacePickerCreateDescription => 'Tạo không gian mới cho nhóm hoặc dự án';

  @override
  String get workspacePickerCurrentLabel => 'Không gian đang dùng';

  @override
  String get workspacePickerDefaultDescription => 'Được mở đầu tiên khi bạn khởi động ứng dụng';

  @override
  String get workspacePickerEmptyMessage => 'Các không gian bạn tạo hoặc được mời tham gia sẽ hiện ở đây.';

  @override
  String get workspacePickerNoResultsMessage => 'Thử tên hoặc gói khác, hoặc xóa nội dung tìm kiếm.';

  @override
  String get workspacePickerRootSection => 'Không gian làm việc gốc';

  @override
  String get workspacePickerTeamBadge => 'Nhóm';

  @override
  String get workspacePickerTeamsSection => 'Nhóm';

  @override
  String get mastermindAccountFilter => 'Tài khoản';

  @override
  String get mastermindActivityEmpty => 'Chưa có hoạt động gần đây';

  @override
  String get mastermindActivityFailed => 'Lỗi';

  @override
  String get mastermindActivityIdle => 'Nhàn rỗi';

  @override
  String get mastermindActivityRunning => 'Đang chạy';

  @override
  String get mastermindActivityTitle => 'Hoạt động';

  @override
  String get mastermindActivityWaiting => 'Đang chờ';

  @override
  String get mastermindAgeBasis => 'Cơ sở tính tuổi';

  @override
  String mastermindAgeDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count ngày trước',
    );
    return '$_temp0';
  }

  @override
  String mastermindAgeHours(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count giờ trước',
    );
    return '$_temp0';
  }

  @override
  String mastermindAgeMinutes(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count phút trước',
      zero: 'vừa xong',
    );
    return '$_temp0';
  }

  @override
  String get mastermindAllCaughtUp => 'Bạn đã xử lý hết';

  @override
  String get mastermindAllFilter => 'Tất cả';

  @override
  String get mastermindAppName => 'Mastermind';

  @override
  String get mastermindAreaCi => 'CI';

  @override
  String get mastermindAreaCost => 'Chi phí';

  @override
  String get mastermindAreaEducation => 'Giáo dục';

  @override
  String get mastermindAreaFinance => 'Tài chính';

  @override
  String get mastermindAreaHub => 'Hub';

  @override
  String get mastermindAreaInfra => 'Hạ tầng';

  @override
  String get mastermindAreaLabel => 'Lĩnh vực';

  @override
  String get mastermindAreaMemory => 'Bộ nhớ';

  @override
  String get mastermindAreaOrg => 'Tổ chức';

  @override
  String get mastermindAreaPerf => 'Hiệu năng';

  @override
  String get mastermindAreaProduct => 'Sản phẩm';

  @override
  String get mastermindAreaQuota => 'Hạn mức';

  @override
  String get mastermindAreaRelease => 'Phát hành';

  @override
  String get mastermindAreaTasks => 'Công việc';

  @override
  String get mastermindAreaUsers => 'Người dùng';

  @override
  String get mastermindAreaUx => 'Trải nghiệm';

  @override
  String get mastermindBackToDecisions => 'Về Quyết định';

  @override
  String get mastermindBackToInbox => 'Về Hộp thư';

  @override
  String get mastermindBackToInsights => 'Về Phân tích';

  @override
  String get mastermindBacklogEmptyTitle => 'Không còn việc tồn';

  @override
  String get mastermindBacklogLabel => 'Việc tồn';

  @override
  String get mastermindBacklogNoMatches => 'Không có việc tồn phù hợp';

  @override
  String get mastermindBacklogSearchPlaceholder => 'Tìm việc tồn';

  @override
  String get mastermindBackToWork => 'Về Công việc';

  @override
  String get mastermindBasisCheckinWorkflow => 'Quy trình kiểm tra định kỳ';

  @override
  String get mastermindBasisGithubDeployment => 'Triển khai GitHub';

  @override
  String get mastermindBasisVercelDeployment => 'Triển khai Vercel';

  @override
  String get mastermindCategoryAuto => 'Tự động';

  @override
  String get mastermindCategoryDelegated => 'Được ủy quyền';

  @override
  String get mastermindCategoryLabel => 'Phân loại';

  @override
  String get mastermindCategoryUser => 'Bạn';

  @override
  String get mastermindChartBurn => 'Tốc độ tiêu hao';

  @override
  String get mastermindChartCiJobs => 'Tác vụ CI';

  @override
  String get mastermindChartCreditsBalance => 'Số dư tín dụng';

  @override
  String get mastermindChartCreditsBurn => 'Tiêu hao mỗi ngày và mục tiêu';

  @override
  String get mastermindChartCreditsVsTarget => 'Tiêu hao so với mục tiêu';

  @override
  String get mastermindChartDeliveryModes => 'Cách chuyển tin';

  @override
  String get mastermindChartFailures => 'Lượt chạy lỗi';

  @override
  String get mastermindChartFleetCounts => 'Luồng theo vai trò';

  @override
  String get mastermindChartFleetStates => 'Trạng thái luồng';

  @override
  String get mastermindChartFleetTree => 'Cấu trúc đội ngũ';

  @override
  String get mastermindChartGoneTitle => 'Biểu đồ này không còn trong Mastermind';

  @override
  String get mastermindChartLatency => 'Thời gian nhận kết quả';

  @override
  String get mastermindChartMergeToLive => 'Từ merge đến khi chạy';

  @override
  String get mastermindChartMessageFlow => 'Luồng tin nhắn';

  @override
  String get mastermindChartMessageHeatmap => 'Tin nhắn theo giờ';

  @override
  String get mastermindChartModelDuration => 'Thời lượng trung vị';

  @override
  String get mastermindChartModelRuns => 'Lượt chạy theo mô hình';

  @override
  String get mastermindChartModelSuccess => 'Thành công và làm lại';

  @override
  String get mastermindChartOpenPrs => 'Pull request đang mở';

  @override
  String get mastermindChartPendingRuns => 'Lượt chạy chờ xử lý';

  @override
  String get mastermindChartProjection => 'Dự báo khi đặt lại';

  @override
  String get mastermindChartQueueDepth => 'Độ sâu hàng đợi';

  @override
  String get mastermindChartSessionPerSuccess => 'Mức dùng phiên mỗi lần thành công';

  @override
  String get mastermindChartSessionRemaining => 'Hạn mức phiên còn lại';

  @override
  String get mastermindChartShips => 'Bản phát hành production';

  @override
  String get mastermindChartTokensPerSuccess => 'Token mỗi lần thành công';

  @override
  String get mastermindChartWeeklyRemaining => 'Hạn mức tuần còn lại';

  @override
  String get mastermindCi => 'CI';

  @override
  String get mastermindColumnChange7d => 'Thay đổi 7 ngày';

  @override
  String get mastermindColumnChildrenPerRoot => 'Luồng con mỗi gốc';

  @override
  String get mastermindColumnDay => 'Ngày';

  @override
  String get mastermindColumnDeeperPerRoot => 'Luồng sâu hơn mỗi gốc';

  @override
  String get mastermindColumnDepth1 => 'Cấp 1';

  @override
  String get mastermindColumnDepth2Plus => 'Cấp 2 trở lên';

  @override
  String get mastermindColumnFindings => 'Phát hiện';

  @override
  String get mastermindColumnHour => 'Giờ';

  @override
  String get mastermindColumnMedian => 'Trung vị';

  @override
  String get mastermindColumnMessages => 'Tin nhắn';

  @override
  String get mastermindColumnReceiver => 'Bên nhận';

  @override
  String get mastermindColumnRoots => 'Luồng gốc';

  @override
  String get mastermindColumnSender => 'Bên gửi';

  @override
  String get mastermindColumnStatus => 'Trạng thái';

  @override
  String get mastermindColumnTime => 'Thời gian';

  @override
  String get mastermindColumnTopLevel => 'Cấp cao nhất';

  @override
  String get mastermindColumnTotal => 'Tổng';

  @override
  String get mastermindCommit => 'Commit';

  @override
  String mastermindCouldntReadShowing(String time) {
    return 'Không đọc được bản cập nhật mới nhất · đang hiển thị $time';
  }

  @override
  String mastermindCouldntRefreshShowing(String time) {
    return 'Không làm mới được · đang hiển thị $time';
  }

  @override
  String mastermindCountState(int count, String state) {
    return '$count $state';
  }

  @override
  String get mastermindCoverageComplete => 'Đầy đủ';

  @override
  String get mastermindCoverageMissing => 'Không có nguồn';

  @override
  String get mastermindCoveragePartial => 'Dữ liệu một phần';

  @override
  String get mastermindCoverageStale => 'Đã cũ';

  @override
  String get mastermindDataSourcesAction => 'Nguồn dữ liệu';

  @override
  String get mastermindDecidedBy => 'Người quyết định';

  @override
  String get mastermindDecidedByMastermind => 'Mastermind';

  @override
  String mastermindDecidedByRole(String role) {
    return 'Vai trò: $role';
  }

  @override
  String get mastermindDecidedByUser => 'Bạn';

  @override
  String get mastermindDecidedOnLabel => 'Quyết định lúc';

  @override
  String get mastermindDecisionGoneTitle => 'Quyết định này không còn trong Mastermind';

  @override
  String get mastermindDecisionUpdated => 'Quyết định này đã được cập nhật';

  @override
  String get mastermindDecisionsEmpty => 'Không có quyết định gần đây';

  @override
  String get mastermindDecisionsJournalEmpty => 'Chưa có quyết định nào được ghi lại.';

  @override
  String get mastermindDecisionsNoMatches => 'Không có quyết định phù hợp';

  @override
  String get mastermindDecisionsSeeAll => 'Xem tất cả quyết định';

  @override
  String get mastermindDecisionsSegment => 'Quyết định';

  @override
  String mastermindDecisionsSkipped(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count quyết định cũ hơn không có trong bản chụp này.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindDeploy => 'Triển khai';

  @override
  String mastermindDeployCiLine(String deploy, String ci) {
    return 'Triển khai $deploy · CI $ci';
  }

  @override
  String get mastermindDeployError => 'lỗi';

  @override
  String get mastermindDeployFailedFact => 'Triển khai thất bại';

  @override
  String get mastermindDeployFailure => 'thất bại';

  @override
  String get mastermindDeployInProgress => 'đang chạy';

  @override
  String get mastermindDeployInactive => 'không hoạt động';

  @override
  String get mastermindDeployPending => 'chờ xử lý';

  @override
  String get mastermindDeployQueued => 'trong hàng đợi';

  @override
  String get mastermindDeploySuccess => 'thành công';

  @override
  String mastermindDurationDays(int count) {
    return '$count ngày';
  }

  @override
  String mastermindDurationHours(int count) {
    return '$count giờ';
  }

  @override
  String mastermindDurationMinutes(int count) {
    return '$count phút';
  }

  @override
  String get mastermindEffortFilter => 'Mức nỗ lực';

  @override
  String get mastermindEnvProduction => 'Production';

  @override
  String get mastermindEnvStaging => 'Staging';

  @override
  String get mastermindEnvironmentsTitle => 'Môi trường';

  @override
  String get mastermindEventBacklog => 'Việc tồn';

  @override
  String get mastermindEventDecision => 'Quyết định';

  @override
  String get mastermindEventEnvironment => 'Môi trường';

  @override
  String get mastermindEventLane => 'Luồng việc';

  @override
  String get mastermindEventNeedsYou => 'Cần bạn';

  @override
  String get mastermindEventProduct => 'Phát hành';

  @override
  String get mastermindEventQuota => 'Hạn mức';

  @override
  String get mastermindEventReceipt => 'Biên nhận';

  @override
  String get mastermindEvidence => 'Bằng chứng';

  @override
  String get mastermindFilterAll => 'Tất cả';

  @override
  String get mastermindFilterButton => 'Bộ lọc';

  @override
  String get mastermindFilterOther => 'Khác';

  @override
  String get mastermindFilterRunning => 'Đang chạy';

  @override
  String get mastermindFilterWaiting => 'Đang chờ';

  @override
  String mastermindFloor(String value) {
    return 'Ngưỡng $value';
  }

  @override
  String get mastermindForbiddenMessage => 'Hãy nhờ chủ sở hữu Mastermind cấp quyền truy cập.';

  @override
  String get mastermindForbiddenTitle => 'Tài khoản này không được phép xem Mastermind';

  @override
  String mastermindForecastEmptyAt(String dateTime) {
    return 'Dự kiến hết lúc $dateTime';
  }

  @override
  String get mastermindForecastNone => 'Không dự kiến hết trước khi đặt lại';

  @override
  String get mastermindFreshCached => 'từ bộ đệm';

  @override
  String get mastermindFreshFresh => 'mới';

  @override
  String get mastermindFromFleet => 'Từ báo cáo đội tác nhân';

  @override
  String get mastermindFromLanes => 'Theo báo cáo của luồng việc';

  @override
  String get mastermindGroupActions => 'Hành động';

  @override
  String get mastermindGroupDecisions => 'Quyết định dành cho bạn';

  @override
  String get mastermindGroupFyi => 'Để bạn nắm thông tin';

  @override
  String get mastermindInboxNoMatches => 'Không có mục phù hợp';

  @override
  String get mastermindInboxSearchPlaceholder => 'Tìm yêu cầu';

  @override
  String get mastermindInsightsLabel => 'Phân tích';

  @override
  String get mastermindItemAnsweredTitle => 'Mục này đã được trả lời hoặc rút lại';

  @override
  String mastermindItemFor(String kind, String subject) {
    return '$kind cho $subject';
  }

  @override
  String get mastermindItemGoneTitle => 'Mục này không còn trong Mastermind';

  @override
  String get mastermindItemUpdated => 'Câu hỏi này đã được cập nhật';

  @override
  String get mastermindKindAction => 'Hành động';

  @override
  String get mastermindKindBacklog => 'Việc tồn';

  @override
  String get mastermindKindDecision => 'Quyết định';

  @override
  String get mastermindKindDesign => 'Thiết kế';

  @override
  String get mastermindKindFyi => 'Để biết';

  @override
  String get mastermindKindImplementation => 'Triển khai';

  @override
  String get mastermindKindLane => 'Luồng việc';

  @override
  String get mastermindKindResearch => 'Nghiên cứu';

  @override
  String get mastermindKindReview => 'Rà soát';

  @override
  String get mastermindKindStaff => 'Nhân sự';

  @override
  String get mastermindKindTest => 'Kiểm thử';

  @override
  String get mastermindLaneAge => 'Thời gian chạy';

  @override
  String mastermindLaneAgeLine(String state, String duration) {
    return '$state · $duration';
  }

  @override
  String mastermindLaneAgeUnknown(String state) {
    return '$state · chưa công bố thời gian';
  }

  @override
  String get mastermindLaneArea => 'Lĩnh vực';

  @override
  String mastermindLaneEta(String duration) {
    return 'Dự kiến $duration';
  }

  @override
  String mastermindLaneEtaAbout(String duration) {
    return 'Còn khoảng $duration';
  }

  @override
  String get mastermindLaneEtaLabel => 'Thời gian còn lại dự kiến';

  @override
  String get mastermindLaneFinishedTitle => 'Luồng việc này đã kết thúc hoặc bị gỡ';

  @override
  String get mastermindLaneGoneTitle => 'Luồng việc này không còn trong Mastermind';

  @override
  String get mastermindLaneKind => 'Loại';

  @override
  String get mastermindLaneModel => 'Mô hình';

  @override
  String get mastermindLaneProduct => 'Sản phẩm';

  @override
  String get mastermindLaneRole => 'Vai trò';

  @override
  String get mastermindLaneState => 'Trạng thái';

  @override
  String get mastermindLanesAtAGlance => 'Tổng quan luồng việc';

  @override
  String get mastermindLanesEmpty => 'Không có luồng việc nào trong chế độ xem này';

  @override
  String get mastermindLanesLabel => 'Luồng việc';

  @override
  String get mastermindLaneUpdated => 'Luồng việc này đã được cập nhật';

  @override
  String mastermindLastPublished(String age, String time) {
    return 'Mastermind cập nhật lần cuối $age · $time';
  }

  @override
  String get mastermindLess => 'Thu gọn';

  @override
  String mastermindListShowAll(int count) {
    return 'Xem tất cả $count';
  }

  @override
  String get mastermindListShowFewer => 'Thu gọn';

  @override
  String mastermindLiveAgo(String age) {
    return 'Lên production $age';
  }

  @override
  String mastermindLiveFor(String duration) {
    return 'đã chạy $duration';
  }

  @override
  String mastermindMeasuredRuns(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count lượt chạy có đo',
    );
    return '$_temp0';
  }

  @override
  String get mastermindModelNotReported => 'Chưa có thông tin mô hình';

  @override
  String get mastermindMore => 'Xem thêm';

  @override
  String mastermindNameProductArea(String product, String area) {
    return '$product $area';
  }

  @override
  String get mastermindNeedsAttention => 'Cần chú ý';

  @override
  String get mastermindNeedsYouHint => 'Trả lời trong Inbox trên máy Mac.';

  @override
  String mastermindNeedsYouSeeAll(int count) {
    return 'Xem tất cả ($count)';
  }

  @override
  String get mastermindNeedsYouTitle => 'Cần bạn';

  @override
  String get mastermindNoDataInPeriod => 'Không có dữ liệu trong khoảng này';

  @override
  String get mastermindNoProduct => 'Không có sản phẩm';

  @override
  String get mastermindNoSnapshotTitle => 'Mastermind chưa phát hành dữ liệu nào';

  @override
  String get mastermindNotConfiguredMessage => 'Bản dựng này chưa kết nối Mastermind.';

  @override
  String get mastermindNotConnectedTitle => 'Chưa kết nối';

  @override
  String get mastermindNotReported => 'Chưa có dữ liệu';

  @override
  String mastermindNotReportingCount(int count) {
    return '$count chưa báo cáo';
  }

  @override
  String get mastermindNotReversible => 'Không thể hoàn tác';

  @override
  String get mastermindNothingNeedsReply => 'Không có gì cần trả lời';

  @override
  String get mastermindNothingNeedsYou => 'Không có việc cần bạn';

  @override
  String get mastermindNowLabel => 'Hiện tại';

  @override
  String get mastermindObservedAt => 'Thời điểm ghi nhận';

  @override
  String mastermindOfflineShowing(String time) {
    return 'Ngoại tuyến · đang hiển thị $time';
  }

  @override
  String get mastermindOpensLanes => 'Mở danh sách luồng việc';

  @override
  String mastermindOptionRecommended(String option) {
    return '$option · Đề xuất';
  }

  @override
  String get mastermindOriginLabel => 'Nguồn gốc';

  @override
  String get mastermindPartialBucket => 'khoảng chưa trọn';

  @override
  String get mastermindProductFilter => 'Sản phẩm';

  @override
  String get mastermindProductsLabel => 'Sản phẩm';

  @override
  String mastermindPublishedAgo(String age) {
    return 'Cập nhật $age';
  }

  @override
  String mastermindQueuedCount(int count) {
    return '$count trong hàng đợi';
  }

  @override
  String get mastermindQuotaEmpty => 'Chưa báo cáo hạn mức';

  @override
  String get mastermindQuotaTitle => 'Hạn mức';

  @override
  String get mastermindRange24h => '24 giờ';

  @override
  String get mastermindRange7d => '7 ngày';

  @override
  String get mastermindReceiptRecorded => 'Đã ghi nhận biên nhận';

  @override
  String get mastermindRecentDecisionsTitle => 'Quyết định gần đây';

  @override
  String get mastermindRecentEmpty => 'Không có gì mới.';

  @override
  String get mastermindRecommended => 'Đề xuất';

  @override
  String get mastermindRejectedMessage => 'Ảnh chụp dùng định dạng mà phiên bản ứng dụng này không đọc được. Hãy cập nhật ứng dụng.';

  @override
  String get mastermindRejectedOtherMessage => 'Không đọc được bản cập nhật mới nhất.';

  @override
  String get mastermindRejectedTitle => 'Không thể hiển thị ảnh chụp này';

  @override
  String get mastermindReleasesTitle => 'Bản phát hành';

  @override
  String mastermindRepliesWaiting(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count câu trả lời đang chờ gửi',
    );
    return '$_temp0';
  }

  @override
  String get mastermindReplyCheckFailed => 'Không kiểm tra được việc trả lời có khả dụng không.';

  @override
  String get mastermindReplyChecking => 'Đang kiểm tra xem có thể trả lời không…';

  @override
  String get mastermindReplyChooseOrWrite => 'Chọn một phương án hoặc tự viết câu trả lời (tối đa 500 ký tự và 10 dòng).';

  @override
  String mastermindReplyConfirmMessage(String title, String reply) {
    return 'Trả lời cho: $title\nCâu trả lời của bạn: $reply';
  }

  @override
  String get mastermindReplyConfirmTitle => 'Gửi câu trả lời này?';

  @override
  String get mastermindReplyConflict => 'Đã xảy ra sự cố với câu trả lời này. Hãy xem lại và gửi lại.';

  @override
  String mastermindReplyCounter(int count, int limit) {
    return '$count/$limit';
  }

  @override
  String mastermindReplyCounterSemantics(int count, int limit) {
    return 'Đã dùng $count trên $limit ký tự';
  }

  @override
  String get mastermindReplyDiscard => 'Bỏ câu trả lời';

  @override
  String get mastermindReplyForbidden => 'Tài khoản này không thể gửi câu trả lời.';

  @override
  String get mastermindReplyNotSaved => 'Không lưu được câu trả lời trên thiết bị nên chưa gửi. Hãy thử lại.';

  @override
  String get mastermindReplyOnMac => 'Trả lời trên máy Mac';

  @override
  String get mastermindReplyOptionsTitle => 'Câu trả lời của bạn';

  @override
  String get mastermindReplyQueued => 'Đã lưu trên thiết bị. Sẽ gửi khi kết nối được với Mastermind.';

  @override
  String mastermindReplyRateLimited(int minutes) {
    String _temp0 = intl.Intl.pluralLogic(
      minutes,
      locale: localeName,
      other: 'Gửi quá nhiều câu trả lời. Hãy thử lại sau $minutes phút.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindReplyRejected => 'Mastermind không thể nhận câu trả lời này. Hãy kiểm tra và thử lại.';

  @override
  String get mastermindReplySend => 'Gửi trả lời';

  @override
  String get mastermindReplySending => 'Đang gửi…';

  @override
  String get mastermindReplySent => 'Đã gửi · đang chờ Mastermind';

  @override
  String get mastermindReplyStale => 'Câu hỏi đã thay đổi hoặc đã được trả lời. Hãy xem lại.';

  @override
  String get mastermindReplyTextPlaceholder => 'Viết câu trả lời cho Mastermind';

  @override
  String get mastermindReplyTooLarge => 'Câu trả lời quá dài. Hãy giữ trong 500 ký tự và 10 dòng rồi thử lại.';

  @override
  String get mastermindReplyUnauthorized => 'Chúng tôi không xác nhận được phiên đăng nhập của bạn. Hãy thử lại.';

  @override
  String get mastermindReplyUnauthorizedAgain => 'Phiên đăng nhập của bạn không truy cập được Mastermind. Hãy thử lại hoặc đăng xuất rồi đăng nhập lại.';

  @override
  String get mastermindReplyUnsafeText => 'Không thể gửi nội dung này. Hãy chỉ dùng chữ và dấu câu thông thường, không kèm liên kết, dãy số dài hay thông tin cá nhân. Tối đa 10 dòng.';

  @override
  String get mastermindReplyUseRecommended => 'Dùng phương án đề xuất';

  @override
  String mastermindReplyYourReply(String reply) {
    return 'Câu trả lời của bạn: $reply';
  }

  @override
  String get mastermindReservePacing => 'Nhịp dự trữ (quy tắc biểu đồ)';

  @override
  String get mastermindReservePacingInfo => 'Đây là phép kiểm tra dự trữ của biểu đồ, không phải quyết định định tuyến.';

  @override
  String mastermindResetsAt(String dateTime) {
    return 'Đặt lại lúc $dateTime';
  }

  @override
  String get mastermindReversibilityLabel => 'Khả năng hoàn tác';

  @override
  String get mastermindReversible => 'Có thể hoàn tác';

  @override
  String get mastermindReversibleNo => 'Không thể hoàn tác';

  @override
  String get mastermindReversibleYes => 'Có thể hoàn tác';

  @override
  String get mastermindRiskHigh => 'cao';

  @override
  String get mastermindRiskLabel => 'Rủi ro';

  @override
  String mastermindRiskLine(String level) {
    return 'Rủi ro: $level';
  }

  @override
  String get mastermindRiskLow => 'thấp';

  @override
  String get mastermindRiskMed => 'trung bình';

  @override
  String get mastermindRoleFilter => 'Vai trò';

  @override
  String get mastermindSampleData => 'Dữ liệu mẫu';

  @override
  String mastermindSamples(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count mẫu',
    );
    return '$_temp0';
  }

  @override
  String get mastermindScopeCoordination => 'Điều phối';

  @override
  String get mastermindScopeDelivery => 'Phân phối';

  @override
  String get mastermindScopeFleet => 'Đội ngũ';

  @override
  String get mastermindScopeModels => 'Mô hình';

  @override
  String get mastermindScopeUsage => 'Mức sử dụng';

  @override
  String mastermindSectionWithBasis(String section, String basis) {
    return '$section · $basis';
  }

  @override
  String get mastermindSecurityGroup => 'Bảo mật';

  @override
  String get mastermindSecurityIssue => 'Vấn đề bảo mật';

  @override
  String mastermindSecurityLine(String product) {
    return '$product · bản vá bảo mật';
  }

  @override
  String mastermindSelectedReadout(String date, String series, String value) {
    return '$date · $series · $value';
  }

  @override
  String get mastermindSeriesActive => 'Đang chạy';

  @override
  String get mastermindSeriesBalance => 'Số dư';

  @override
  String get mastermindSeriesBurn => 'Tiêu hao';

  @override
  String get mastermindSeriesCapacity => 'Quá tải';

  @override
  String get mastermindSeriesCompleted => 'Hoàn tất';

  @override
  String get mastermindSeriesIdle => 'nhàn rỗi';

  @override
  String get mastermindSeriesOtherError => 'Lỗi khác';

  @override
  String get mastermindSeriesOtherTerminal => 'Kết thúc khác';

  @override
  String get mastermindSeriesQueue => 'Xếp hàng';

  @override
  String get mastermindSeriesQueued => 'Trong hàng đợi';

  @override
  String get mastermindSeriesRework => 'Làm lại';

  @override
  String get mastermindSeriesRunning => 'đang chạy';

  @override
  String get mastermindSeriesStart => 'Bắt đầu';

  @override
  String get mastermindSeriesSteer => 'Điều hướng';

  @override
  String get mastermindSeriesSuccess => 'Thành công';

  @override
  String get mastermindSeriesTarget => 'Mục tiêu';

  @override
  String get mastermindSeriesUnknown => 'Chưa được công bố';

  @override
  String get mastermindSeriesUsageLimit => 'Hết hạn mức';

  @override
  String get mastermindSeriesWaiting => 'đang chờ';

  @override
  String get mastermindSession => 'Phiên';

  @override
  String mastermindSessionLeft(String value) {
    return 'Phiên còn $value';
  }

  @override
  String get mastermindSessionRejectedMessage => 'Hãy thử lại. Nếu vẫn lỗi, hãy đăng xuất rồi đăng nhập lại.';

  @override
  String get mastermindSessionRejectedTitle => 'Mastermind không xác minh được phiên của bạn';

  @override
  String get mastermindShipAllProducts => 'Tất cả';

  @override
  String get mastermindShipCadenceTitle => 'Nhịp phát hành';

  @override
  String mastermindShipChecked(String dateTime) {
    return 'Kiểm tra lúc $dateTime';
  }

  @override
  String mastermindShipCheckedAgo(String age) {
    return 'Kiểm tra $age';
  }

  @override
  String mastermindShipCiBadge(String status) {
    return 'CI $status';
  }

  @override
  String get mastermindShipCiNow => 'CI hiện tại';

  @override
  String mastermindShipCiQueued(String value) {
    return 'Trong hàng đợi $value';
  }

  @override
  String mastermindShipCiRunning(String value) {
    return 'Đang chạy $value';
  }

  @override
  String get mastermindShipCopySha => 'Sao chép mã commit';

  @override
  String mastermindShipDeployBadge(String status) {
    return 'Triển khai $status';
  }

  @override
  String get mastermindShipEmpty => 'Chưa có bản phát hành nào';

  @override
  String get mastermindShipFailing => 'Đang lỗi';

  @override
  String get mastermindShipNoCadence => 'Chưa có nhịp phát hành nào được báo cáo';

  @override
  String get mastermindShipNoDeployments => 'Chưa ghi nhận lần triển khai nào';

  @override
  String get mastermindShipNoEnvironments => 'Chưa có môi trường nào được báo cáo.';

  @override
  String get mastermindShipNoProdRelease => 'Chưa ghi nhận bản phát hành production nào';

  @override
  String get mastermindShipNoPullRequests => 'Chưa có dữ liệu pull request.';

  @override
  String mastermindShipOpenCount(int count) {
    return '$count đang mở';
  }

  @override
  String get mastermindShipPullRequestsTitle => 'Pull request và merge';

  @override
  String mastermindShipReleased(String dateTime) {
    return 'Phát hành $dateTime';
  }

  @override
  String mastermindShipReleasedAgo(String age) {
    return 'Phát hành $age';
  }

  @override
  String get mastermindShipShaCopied => 'Đã sao chép mã commit';

  @override
  String get mastermindShipUntracked => 'Chưa theo dõi';

  @override
  String get mastermindShipWithheld => 'Đã ẩn, xem trên máy Mac';

  @override
  String get mastermindShipWithheldTooltip => 'Chi tiết chỉ có trên máy Mac';

  @override
  String mastermindShowAll(int count) {
    return 'Xem tất cả $count';
  }

  @override
  String get mastermindSignOutAction => 'Đăng xuất và đăng nhập lại';

  @override
  String get mastermindSignOutConfirmAction => 'Đăng xuất';

  @override
  String get mastermindSignOutConfirmMessage => 'Thao tác này đăng xuất bạn khỏi Tuturuuu trên thiết bị này, gồm mọi tài khoản đã lưu. Bạn sẽ cần đăng nhập lại.';

  @override
  String get mastermindSignOutConfirmTitle => 'Đăng xuất khỏi Tuturuuu?';

  @override
  String mastermindSnapshotAt(String time) {
    return 'Ảnh chụp lúc $time';
  }

  @override
  String get mastermindSnapshotOutOfDate => 'Ảnh chụp đã cũ';

  @override
  String get mastermindSnapshotSectionsTitle => 'Các phần';

  @override
  String get mastermindSourceCheckin => 'Kiểm tra định kỳ';

  @override
  String get mastermindSourceCi => 'CI';

  @override
  String get mastermindSourceDecisions => 'Quyết định';

  @override
  String get mastermindSourceDirectory => 'Danh bạ vai trò';

  @override
  String get mastermindSourceGithub => 'GitHub';

  @override
  String get mastermindSourceInbox => 'Hộp thư';

  @override
  String get mastermindSourceLedger => 'Sổ cái';

  @override
  String get mastermindSourceOpenItems => 'Mục đang mở';

  @override
  String get mastermindSourceQuotaCache => 'Bộ đệm hạn mức';

  @override
  String get mastermindSourceQuotaWatcher => 'Theo dõi hạn mức';

  @override
  String get mastermindSourceSpeed => 'Tốc độ';

  @override
  String get mastermindSourceStateOk => 'Ổn';

  @override
  String get mastermindSourceT3 => 'T3';

  @override
  String get mastermindSourceWorkforce => 'Nhân lực';

  @override
  String mastermindSourcesDegraded(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count nguồn bị suy giảm',
    );
    return '$_temp0';
  }

  @override
  String get mastermindSourcesTitle => 'Nguồn';

  @override
  String get mastermindStaffEmpty => 'Chưa có vai trò nhân sự nào được báo cáo.';

  @override
  String get mastermindStaffGroup => 'Nhân sự';

  @override
  String mastermindStaffSummary(int count, int running) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count vai trò',
    );
    return '$_temp0 · $running đang chạy';
  }

  @override
  String get mastermindStaffUnknownModel => 'Chưa được công bố';

  @override
  String get mastermindStateAnswered => 'đã trả lời';

  @override
  String get mastermindStateCancelled => 'đã hủy';

  @override
  String get mastermindStateCompleted => 'hoàn tất';

  @override
  String get mastermindStateFailed => 'thất bại';

  @override
  String get mastermindStateIdle => 'nhàn rỗi';

  @override
  String get mastermindStateOpen => 'đang mở';

  @override
  String get mastermindStateQueued => 'trong hàng đợi';

  @override
  String get mastermindStateRunning => 'đang chạy';

  @override
  String get mastermindStateStale => 'đã cũ';

  @override
  String get mastermindStateUnknown => 'Chưa được công bố';

  @override
  String get mastermindStateWaiting => 'đang chờ';

  @override
  String get mastermindStateWithdrawn => 'đã rút';

  @override
  String mastermindSummaryAsOf(String time) {
    return 'tính đến $time';
  }

  @override
  String mastermindSummaryAtLeast(int count) {
    return 'ít nhất $count';
  }

  @override
  String get mastermindSummaryCreditsNeedsTarget => 'Cần có mục tiêu theo ngày.';

  @override
  String get mastermindSummaryCreditsNote => 'Tín dụng không phải tiền hay token.';

  @override
  String get mastermindSummaryCreditsTargetMissing => 'Chưa có mục tiêu theo ngày.';

  @override
  String get mastermindSummaryDeliveryModesUnavailable => 'Không có số liệu cách chuyển tin.';

  @override
  String get mastermindSummaryEstimateNotCost => 'Ước tính, không phải chi phí.';

  @override
  String mastermindSummaryFleetNow(String running, String waiting, String idle) {
    return 'Hiện tại: $running đang chạy, $waiting đang chờ, $idle nhàn rỗi.';
  }

  @override
  String get mastermindSummaryLatencyCaveat => 'Đo theo lần chạy cha đã ghi nhận.';

  @override
  String mastermindSummaryModelsTop(String model, int count, String success) {
    return '$model chạy nhiều nhất: $count lượt, thành công $success.';
  }

  @override
  String get mastermindSummaryNoMessageStream => 'Không khả dụng: chưa ghi nhận luồng tin nhắn.';

  @override
  String mastermindSummaryShipsLowerBound(int count) {
    return 'Ghi nhận ít nhất $count bản phát hành production.';
  }

  @override
  String mastermindSummaryUsageLowest(String account, String percent) {
    return '$account còn ít nhất: $percent.';
  }

  @override
  String mastermindSummaryUsageShort(String time) {
    return 'Dự báo SHORT khi đặt lại lúc $time.';
  }

  @override
  String get mastermindSummaryWeeklyNotReported => 'Nguồn không báo cáo hạn mức tuần.';

  @override
  String get mastermindTabHome => 'Hôm nay';

  @override
  String get mastermindTabInbox => 'Hộp thư';

  @override
  String get mastermindTabInsights => 'Mức sử dụng';

  @override
  String get mastermindTabShip => 'Phát hành';

  @override
  String get mastermindTabWork => 'Công việc';

  @override
  String get mastermindTableLink => 'Bảng';

  @override
  String get mastermindTentative => 'tạm tính';

  @override
  String get mastermindTimeZoneCaption => 'GMT+7';

  @override
  String get mastermindTitle => 'Mastermind';

  @override
  String get mastermindTryAgain => 'Thử lại';

  @override
  String mastermindTimeDaysShort(int count) {
    return '$count ngày';
  }

  @override
  String mastermindTimeHoursShort(int count) {
    return '$count giờ';
  }

  @override
  String mastermindTimeMinutesShort(int count) {
    return '$count phút';
  }

  @override
  String get mastermindTimeNow => 'vừa xong';

  @override
  String mastermindAskedTime(String time) {
    return 'Đã hỏi $time';
  }

  @override
  String mastermindTimeSpoken(String relative, String absolute) {
    return '$relative, $absolute';
  }

  @override
  String mastermindTimeSpokenDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count ngày trước',
    );
    return '$_temp0';
  }

  @override
  String mastermindTimeSpokenHours(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count giờ trước',
    );
    return '$_temp0';
  }

  @override
  String mastermindTimeSpokenMinutes(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count phút trước',
    );
    return '$_temp0';
  }

  @override
  String get mastermindTimeSpokenNow => 'vừa xong';

  @override
  String get mastermindQuotaUnreadable => 'Ngừng hoạt động / không đọc được';

  @override
  String get mastermindUnavailable => 'Không khả dụng';

  @override
  String mastermindUnitCredits(String value) {
    return '$value tín dụng';
  }

  @override
  String mastermindUnitCreditsPerDay(String value) {
    return '$value tín dụng/ngày';
  }

  @override
  String mastermindUnitHours(String value) {
    return '$value giờ';
  }

  @override
  String mastermindUnitMinutes(String value) {
    return '$value phút';
  }

  @override
  String mastermindUnitPercent(String value) {
    return '$value%';
  }

  @override
  String mastermindUnitPp(String value) {
    return '$value điểm %';
  }

  @override
  String mastermindUnitPpPerHour(String value) {
    return '$value điểm %/giờ';
  }

  @override
  String mastermindUnitSeconds(String value) {
    return '$value giây';
  }

  @override
  String mastermindUnitTokens(String value) {
    return '$value token';
  }

  @override
  String get mastermindUnknown => 'Chưa được công bố';

  @override
  String get mastermindUnreachableMessage => 'Mỗi lần thất bại, thời gian chờ thử lại sẽ dài hơn.';

  @override
  String get mastermindUnreachableTitle => 'Không thể kết nối Mastermind';

  @override
  String mastermindUpdateAppShowing(String time) {
    return 'Hãy cập nhật ứng dụng để đọc dữ liệu Mastermind mới nhất · đang hiển thị $time';
  }

  @override
  String mastermindUpdatedAt(String time) {
    return 'Cập nhật $time';
  }

  @override
  String get mastermindUsageBudgetLeft => 'Hạn mức còn lại';

  @override
  String get mastermindUsageBurnNotMeasured => 'Chưa đo được tốc độ tiêu hao';

  @override
  String get mastermindUsageCreditsTitle => 'Tín dụng Codex';

  @override
  String get mastermindUsageEmpty => 'Chưa có dữ liệu mức sử dụng.';

  @override
  String get mastermindUsageForecastsTitle => 'Dự báo';

  @override
  String get mastermindUsageLink => 'Mức sử dụng';

  @override
  String get mastermindUsagePacing => 'Nhịp sử dụng';

  @override
  String get mastermindUsageSessionLeft => 'Phiên còn lại';

  @override
  String mastermindUsageTableFor(String chart) {
    return 'Bảng $chart';
  }

  @override
  String get mastermindUsageTargetUnavailable => 'Chưa có mục tiêu';

  @override
  String get mastermindUsageVerdictNone => 'Chưa có dữ liệu nhịp';

  @override
  String get mastermindUsageVerdictOk => 'Đúng nhịp';

  @override
  String get mastermindUsageVerdictShort => 'Sắp thiếu';

  @override
  String get mastermindUsageVerdictSurplus => 'Dư';

  @override
  String get mastermindUsageWeeklyLeft => 'Tuần còn lại';

  @override
  String get mastermindVersion => 'Phiên bản';

  @override
  String mastermindWaitingOnYou(int count) {
    return '$count chờ bạn';
  }

  @override
  String get mastermindWeekly => 'Hằng tuần';

  @override
  String mastermindWeeklyLeft(String value) {
    return 'Tuần còn $value';
  }

  @override
  String get mastermindWhy => 'Lý do';

  @override
  String get mastermindWhyMissing => 'Chưa ghi lý do';

  @override
  String get mastermindWorkClearFilters => 'Xóa bộ lọc';

  @override
  String get mastermindWorkEmpty => 'Hiện chưa có luồng việc nào';

  @override
  String get mastermindWorkNoMatches => 'Không có luồng việc phù hợp';

  @override
  String get mastermindWorkSearchPlaceholder => 'Tìm luồng việc';

  @override
  String get audienceModeGeneral => 'Chung';

  @override
  String get audienceModeEducation => 'Giáo dục';

  @override
  String get audienceModeGeneralDescription => 'Ưu tiên công việc, lịch và tài chính';

  @override
  String get audienceModeEducationDescription => 'Ưu tiên lớp học, điểm danh và báo cáo';

  @override
  String get settingsModeTitle => 'Chế độ';

  @override
  String get settingsModeDescription => 'Thay đổi nội dung ứng dụng hiển thị trước. Không thay đổi quyền truy cập của bạn.';

  @override
  String get settingsModeMine => 'Chế độ của bạn tại đây';

  @override
  String settingsModeWorkspaceDefault(String mode) {
    return 'Mặc định của không gian làm việc ($mode)';
  }

  @override
  String settingsModeAccountDefault(String mode) {
    return 'Mặc định của bạn ($mode)';
  }

  @override
  String get settingsModeWorkspaceDefaultTitle => 'Mặc định cho thành viên';

  @override
  String get settingsModeWorkspaceDefaultSubtitle => 'Thành viên vẫn có thể tự chọn';

  @override
  String get settingsModeNotSet => 'Chưa đặt';

  @override
  String get settingsModeSaveFailed => 'Không thể lưu chế độ. Vui lòng thử lại.';

  @override
  String get classesTodayTitle => 'Lớp học hôm nay';

  @override
  String get classesTodayAllTitle => 'Tất cả lớp học hôm nay';

  @override
  String get classesTodayShowAll => 'Hiện tất cả';

  @override
  String get classesTodayShowMine => 'Lớp của tôi';

  @override
  String get classesTodayEmpty => 'Hôm nay không có lớp';

  @override
  String get classesUntitled => 'Lớp chưa đặt tên';

  @override
  String get classesInProgress => 'Đang diễn ra';

  @override
  String get classesDone => 'Đã xong';

  @override
  String settingsModeFallbackDefault(String mode) {
    return 'Mặc định ($mode)';
  }

  @override
  String get classesTodayStale => 'Không thể làm mới. Đang hiển thị danh sách lớp đã lưu gần nhất.';

  @override
  String get mastermindNotPublished => 'Chưa được công bố';

  @override
  String get mastermindNotConnected => 'Chưa kết nối';

  @override
  String get mastermindSourceDown => 'Nguồn không hoạt động';

  @override
  String get mastermindGapNoSamples => 'Chưa công bố mẫu dữ liệu';

  @override
  String get mastermindGapAccountSwitch => 'Đã đổi tài khoản';

  @override
  String get mastermindGapReset => 'Đặt lại hạn mức';

  @override
  String get mastermindRecentlyResolved => 'Đã xử lý gần đây';

  @override
  String get mastermindReplyPendingShort => 'Đang chờ gửi';

  @override
  String get mastermindAskTitle => 'Yêu cầu';

  @override
  String get mastermindOpensItem => 'Mở yêu cầu';

  @override
  String get mastermindItemOpenOnMacReason => 'Mastermind chưa công bố đầy đủ yêu cầu này. Hãy đọc trong Hộp thư trên máy Mac.';

  @override
  String get mastermindItemOpenOnMac => 'Chi tiết đầy đủ trên máy Mac';

  @override
  String get mastermindResolvedOutcome => 'Kết quả';

  @override
  String get mastermindResolvedNoAnswer => 'Mastermind đã đóng yêu cầu này mà không ghi lại câu trả lời.';

  @override
  String mastermindResolvedAnswer(String answer) {
    return 'Câu trả lời: $answer';
  }

  @override
  String mastermindResolvedWith(String answer) {
    return 'Đã xử lý · $answer';
  }

  @override
  String get mastermindResolvedState => 'Đã xử lý';

  @override
  String get mastermindNothingResolvedReason => 'Yêu cầu sẽ hiện ở đây khi Mastermind ghi nhận câu trả lời.';

  @override
  String get mastermindNothingResolved => 'Chưa có yêu cầu nào được xử lý gần đây';

  @override
  String get mastermindNothingNeedsYouReason => 'Mastermind sẽ hiện yêu cầu ở đây khi một luồng cần bạn trả lời.';

  @override
  String get mastermindInboxNoMatchesReason => 'Không có mục nào trong chế độ xem này khớp với tìm kiếm hoặc bộ lọc.';

  @override
  String get mastermindInboxClearFilters => 'Xóa tìm kiếm và bộ lọc';

  @override
  String get mastermindInboxSearchAction => 'Tìm trong Hộp thư';

  @override
  String get mastermindInboxLoadingMore => 'Đang tải thêm';

  @override
  String get mastermindInboxLoadMoreFailed => 'Không tải thêm được yêu cầu.';

  @override
  String get mastermindInboxEndOfList => 'Đó là tất cả yêu cầu';

  @override
  String get mastermindInboxResolvedSegment => 'Đã xử lý';

  @override
  String mastermindLastChecked(String time) {
    return 'Kiểm tra lần cuối $time';
  }

  @override
  String mastermindGapSummary(String start, String end, String reason) {
    return 'Khoảng trống $start–$end: $reason';
  }

  @override
  String get mastermindThreadsTitle => 'Hội thoại';

  @override
  String get mastermindBackToThreads => 'Về Hội thoại';

  @override
  String get mastermindAnsweredOnPhone => 'Đã trả lời trên điện thoại';

  @override
  String get mastermindAnsweredOnMac => 'Đã trả lời trên Mac';

  @override
  String get mastermindAnsweredInChat => 'Đã trả lời trong trò chuyện';

  @override
  String get mastermindAnsweredAutomatically => 'Đã trả lời tự động';

  @override
  String get mastermindAnsweredElsewhere => 'Đã trả lời ở nơi khác';

  @override
  String get mastermindAlreadyAnsweredOnPhone => 'Đã được trả lời trên điện thoại';

  @override
  String get mastermindAlreadyAnsweredOnMac => 'Đã được trả lời trên Mac';

  @override
  String get mastermindAlreadyAnsweredInChat => 'Đã được trả lời trong trò chuyện';

  @override
  String get mastermindAlreadyAnsweredAutomatically => 'Đã được trả lời tự động';

  @override
  String get mastermindAlreadyAnsweredElsewhere => 'Đã được trả lời ở nơi khác';

  @override
  String get mastermindWithdrawnNoLongerNeeded => 'Đã rút lại · không còn cần nữa';

  @override
  String get mastermindAnsweredByYou => 'bạn';

  @override
  String get mastermindViaPhone => 'trên điện thoại';

  @override
  String get mastermindViaMac => 'trên Mac';

  @override
  String get mastermindViaChat => 'trong trò chuyện';

  @override
  String get mastermindViaAuto => 'tự động';

  @override
  String get mastermindAnsweredInBatch => 'Đã trả lời theo lô';

  @override
  String get mastermindAlreadyAnsweredInBatch => 'Đã được trả lời theo lô';

  @override
  String get mastermindViaBatch => 'theo lô';

  @override
  String get mastermindAskDeadlineWithinHours => 'Cần trả lời trong vài giờ';

  @override
  String get mastermindAskDeadlineToday => 'Cần trả lời hôm nay';

  @override
  String get mastermindAskDeadlineTonight => 'Cần trả lời tối nay';

  @override
  String get mastermindAskDeadlineThisWeek => 'Cần trả lời trong tuần này';

  @override
  String get mastermindAskUrgencyHigh => 'Ưu tiên cao';

  @override
  String get mastermindAskUrgencyUrgent => 'Khẩn cấp';

  @override
  String get mastermindAskWhyRecommended => 'Vì sao được đề xuất';

  @override
  String get mastermindAskIfNoAnswerTitle => 'Nếu bạn không trả lời';

  @override
  String mastermindAskIfNoAnswer(String option) {
    return 'Nếu không trả lời: $option';
  }

  @override
  String mastermindAskRisk(String risk) {
    return 'Rủi ro: $risk';
  }

  @override
  String get mastermindAskReversible => 'Có thể hoàn tác sau';

  @override
  String get mastermindAskNotReversible => 'Không thể hoàn tác';

  @override
  String mastermindAskBlocks(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Đang chặn $count luồng',
    );
    return '$_temp0';
  }

  @override
  String mastermindAskDueAt(String time) {
    return 'Hạn $time';
  }

  @override
  String get mastermindAskAnsweredPhone => 'Đã trả lời trên điện thoại';

  @override
  String get mastermindAskAnsweredMac => 'Đã trả lời trên máy Mac';

  @override
  String get mastermindAskAnsweredChat => 'Đã trả lời trong cuộc trò chuyện';

  @override
  String get mastermindAskAnsweredAuto => 'Đã trả lời tự động';

  @override
  String get mastermindAskAnsweredBatch => 'Đã trả lời theo lô';

  @override
  String get mastermindAskAnsweredElsewhere => 'Đã trả lời ở nơi khác';

  @override
  String get mastermindAskLinksTitle => 'Liên kết';

  @override
  String get mastermindAskLaneLink => 'Luồng ⟶';

  @override
  String get mastermindAskActionAnswer => 'Trả lời tại đây';

  @override
  String get mastermindAskActionRunOnMac => 'Thực hiện trên máy Mac';

  @override
  String get mastermindAskActionPhysical => 'Cần một bước thực tế';

  @override
  String get mastermindAskActionFyi => 'Để bạn biết';

  @override
  String get mastermindAskRemindAtMac => 'Nhắc tôi khi ở máy Mac';

  @override
  String get mastermindAskRemindAtMacSoon => 'Sắp ra mắt';

  @override
  String get settingsShareTelemetry => 'Chia sẻ dữ liệu phân tích và báo cáo sự cố';

  @override
  String get settingsPrivacy => 'Quyền riêng tư';

  @override
  String get settingsTelemetryError => 'Không thể cập nhật lựa chọn chia sẻ. Nhấn để thử lại.';

  @override
  String mastermindMachineUpdated(String time) {
    return 'Tính đến $time';
  }

  @override
  String mastermindMachineLastSeen(String time) {
    return 'Thấy lần cuối $time';
  }

  @override
  String mastermindMachineSummary(int total, int online, int attention) {
    return '$total máy · $online trực tuyến · $attention cần chú ý';
  }

  @override
  String get machineTextMachines => 'Máy';

  @override
  String get machineTextAttention => 'Cần chú ý';

  @override
  String get machineTextOnline => 'Trực tuyến';

  @override
  String get machineTextAsleep => 'Đang ngủ';

  @override
  String get machineTextOffline => 'Ngoại tuyến';

  @override
  String get machineTextUnknown => 'Không rõ';

  @override
  String get machineTextOfflineGroup => 'Đang ngủ hoặc ngoại tuyến';

  @override
  String get machineTextNotPublished => 'Dữ liệu máy chưa được công bố';

  @override
  String get machineTextEmpty => 'Chưa có máy nào được báo cáo';

  @override
  String get machineTextGone => 'Máy này không còn được báo cáo';

  @override
  String get machineTextUnavailable => 'Không khả dụng';

  @override
  String get machineTextStale => 'Dữ liệu thu thập đã cũ; hiển thị giá trị gần nhất';

  @override
  String get machineTextPartial => 'Phạm vi thu thập chưa đầy đủ';

  @override
  String get machineTextNow => 'Hiện tại';

  @override
  String get machineTextRunning => 'Đang chạy';

  @override
  String get machineTextRules => 'Quy tắc';

  @override
  String get machineTextAlerts => 'Cảnh báo';

  @override
  String get machineTextHistory => 'Lịch sử';

  @override
  String get machineTextKeepAwake => 'Giữ máy thức';

  @override
  String get machineTextSample => 'Dữ liệu MẪU';

  @override
  String get machineTextSampleToggle => 'Dùng dữ liệu máy mẫu';

  @override
  String get machineTextStatus => 'Trạng thái và cấu hình';

  @override
  String get machineTextCpu => 'CPU';

  @override
  String get machineTextRam => 'Bộ nhớ';

  @override
  String get machineTextDisk => 'Đĩa còn trống';

  @override
  String get machineTextSwap => 'Bộ nhớ hoán đổi';

  @override
  String get machineTextTemperature => 'Nhiệt độ';

  @override
  String get machineTextBuild => 'Build';

  @override
  String get machineTextStudio => 'Studio';

  @override
  String get machineTextLaptop => 'Máy tính xách tay';

  @override
  String get machineTextDevbox => 'Máy phát triển';

  @override
  String get machineTextLane => 'Luồng công việc';

  @override
  String get machineTextTest => 'Kiểm thử';

  @override
  String get machineTextActive => 'Lập lịch đang hoạt động';

  @override
  String get machineTextDraining => 'Ngừng nhận việc';

  @override
  String get machineTextPaused => 'Đã tạm dừng lập lịch';

  @override
  String get machineTextThermal => 'Cảnh báo nhiệt độ';

  @override
  String get machineTextWarning => 'Cảnh báo';

  @override
  String get machineTextCritical => 'Nghiêm trọng';

  @override
  String get machineTextNominal => 'Bình thường';

  @override
  String get machineTextFair => 'Khá';

  @override
  String get machineTextSerious => 'Nặng';

  @override
  String get machineTextMacos => 'macOS';

  @override
  String get machineTextLinux => 'Linux';

  @override
  String get machineTextWindows => 'Windows';

  @override
  String get machineTextNone => 'Chưa có báo cáo';

  @override
  String get machineTextLastKnown => 'Giá trị gần nhất';

  @override
  String get machineTextDay => '24 giờ';

  @override
  String get machineTextWeek => '7 ngày';

  @override
  String get machineTextTable => 'Bảng';

  @override
  String get machineTextTime => 'Thời gian';

  @override
  String get machineTextCores => 'Số nhân';

  @override
  String get machineTextLoad => 'Tải (1 phút)';

  @override
  String get machineTextMacGuide => 'Trong Cài đặt hệ thống, mở Năng lượng và ngăn tự động ngủ khi cắm điện. Cắm nguồn và giữ nắp máy mở. Mastermind không điều khiển máy này.';

  @override
  String get machineTextLinuxGuide => 'Dùng cài đặt Nguồn của màn hình nền để ngăn tự động tạm ngưng khi cắm điện. Mastermind không điều khiển máy này.';

  @override
  String get machineTextWindowsGuide => 'Trong Cài đặt, mở Hệ thống > Nguồn và pin > Màn hình và chế độ ngủ. Chọn chế độ ngủ khi cắm điện. Mastermind không điều khiển máy này.';

  @override
  String get machineTextUnknownGuide => 'Dùng cài đặt nguồn của hệ điều hành để giữ máy thức khi cắm điện. Mastermind không điều khiển máy này.';

  @override
  String get machineTextOther => 'Khác';

  @override
  String get machineTextProdHost => 'Máy production';

  @override
  String get machineTextMergeTrain => 'Hàng đợi hợp nhất';

  @override
  String get machineTextFindingsOnly => 'Chỉ báo cáo phát hiện';

  @override
  String get machineTextProdReadsHereOnly => 'Chỉ máy này đọc production';

  @override
  String get machineTextNeverBuilds => 'Không bao giờ build';

  @override
  String get machineTextNoHeavyWork => 'Không chạy việc nặng';

  @override
  String get machineTextLightWorkOnly => 'Chỉ chạy việc nhẹ';

  @override
  String get machineTextProdHostReadOnly => 'Máy production: chỉ đọc';

  @override
  String get machineTextDiskLow => 'Dung lượng đĩa thấp';

  @override
  String get machineTextLoadHigh => 'Tải vượt số nhân';

  @override
  String get machineTextSwapHigh => 'Bộ nhớ hoán đổi cao';

  @override
  String get machineTextRamGb => 'RAM (GB)';

  @override
  String get machineTextDiskGb => 'Đĩa (GB)';

  @override
  String get mastermindCatchupTitle => 'Từ lần bạn xem gần nhất';

  @override
  String get mastermindCatchupWindowSince => 'Từ lần ghé thăm trước';

  @override
  String get mastermindCatchupWindowDay => '24 giờ qua';

  @override
  String get mastermindCatchupWelcome => 'Chào mừng đến với Mastermind. Đây là những gì đã diễn ra trong ngày qua.';

  @override
  String get mastermindCatchupQuiet => 'Không có gì mới từ lần bạn xem trước';

  @override
  String get mastermindCatchupQuietFirstRun => 'Chưa có gì xảy ra trong ngày qua.';

  @override
  String get mastermindCatchupPartial => 'Một số cập nhật có thể bị thiếu';

  @override
  String get mastermindCatchupSectionShipped => 'Đã phát hành';

  @override
  String get mastermindCatchupSectionBlocked => 'Bị chặn';

  @override
  String get mastermindCatchupSectionChanged => 'Thay đổi';

  @override
  String get mastermindCatchupSectionUsage => 'Mức dùng & sức khỏe';

  @override
  String get mastermindCatchupSectionOther => 'Cập nhật khác';

  @override
  String mastermindCatchupCountNeedsYou(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count cần bạn',
    );
    return '$_temp0';
  }

  @override
  String mastermindCatchupCountShipped(int count) {
    return '$count đã phát hành';
  }

  @override
  String mastermindCatchupCountBlocked(int count) {
    return '$count bị chặn';
  }

  @override
  String mastermindCatchupCountChanged(int count) {
    return '$count thay đổi';
  }

  @override
  String get mastermindCatchupNewDivider => 'Mới từ lần ghé thăm trước';

  @override
  String mastermindCatchupShowEarlier(int count) {
    return 'Hiện $count mục cũ hơn';
  }

  @override
  String get mastermindCatchupSecurityUpdate => 'Cập nhật bảo mật';

  @override
  String mastermindCatchupOnIt(String name) {
    return '$name đang xử lý';
  }

  @override
  String get mastermindCatchupButton => 'Cập nhật cho tôi';

  @override
  String get mastermindCatchupRefreshing => 'Đang cập nhật…';

  @override
  String get mastermindCatchupUpToDate => 'Bạn đã cập nhật mới nhất';

  @override
  String get mastermindCatchupFailed => 'Không cập nhật được. Thử lại.';

  @override
  String get mastermindCatchupOpensLink => 'Mở trong trình duyệt';

  @override
  String mastermindCatchupGroupLabel(String product, int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count cập nhật',
    );
    return '$product, $_temp0';
  }

  @override
  String get mastermindRelNow => 'vừa xong';

  @override
  String mastermindRelMinutes(int count) {
    return '$count phút';
  }

  @override
  String mastermindRelHours(int count) {
    return '$count giờ';
  }

  @override
  String mastermindRelHoursMinutes(int hours, int minutes) {
    return '$hours giờ $minutes phút';
  }

  @override
  String mastermindRelDays(int count) {
    return '$count ngày';
  }

  @override
  String get mastermindRelShowExact => 'Xem giờ chính xác';

  @override
  String get mastermindCatchupSettingsAction => 'Cài đặt bản tin';

  @override
  String get mastermindMorningCatchup => 'Bản tin buổi sáng';

  @override
  String get mastermindMorningCatchupSubtitle => 'Một thông báo cho biết bản tin đã sẵn sàng. Lưu trên thiết bị này; việc gửi sẽ bắt đầu khi hub hỗ trợ.';

  @override
  String get mastermindMorningCatchupTime => 'Giờ';

  @override
  String get mastermindCatchupPushBody => 'Bản tin của bạn đã sẵn sàng';

  @override
  String get mastermindSecurityFix => 'Bản vá bảo mật';

  @override
  String get telemetryConsentTitle => 'Giúp cải thiện Tuturuuu?';

  @override
  String get telemetryConsentBody => 'Chia sẻ dữ liệu sử dụng và báo cáo sự cố với Google Firebase Analytics và Crashlytics để chúng tôi sửa lỗi và cải thiện ứng dụng. Gồm mã định danh ứng dụng và thiết bị, sự kiện sử dụng, báo cáo sự cố, thời gian khởi động và thông tin yêu cầu API lỗi (máy chủ, mẫu đường dẫn, trạng thái và thời lượng). Dữ liệu cũng gồm thông tin thiết bị và hệ điều hành. Bạn có thể đổi lựa chọn bất cứ lúc nào tại Cài đặt > Tùy chọn > Quyền riêng tư.';

  @override
  String get telemetryFirebaseInstallationDisclosure => 'Cho phép phân tích và báo cáo sự cố cũng tạo một mã định danh bản cài đặt Firebase (Firebase Installation ID) trên thiết bị này (iOS và Android), giúp Google phân biệt các bản cài đặt ứng dụng. Chúng tôi không gửi thông tin tài khoản của bạn cho Google cùng với mã này.';

  @override
  String get telemetryConsentAllow => 'Cho phép';

  @override
  String get telemetryConsentDeny => 'Không cho phép';

  @override
  String get telemetryConsentLearnMore => 'Chi tiết về quyền riêng tư';

  @override
  String get telemetryConsentLead => 'Chia sẻ báo cáo sự cố và dữ liệu sử dụng với Google Firebase Analytics và Crashlytics để chúng tôi sửa lỗi nhanh hơn.';

  @override
  String get telemetryConsentCrashTitle => 'Báo cáo sự cố';

  @override
  String get telemetryConsentCrashBody => 'Điều gì đã xảy ra khi ứng dụng gặp sự cố hoặc lỗi.';

  @override
  String get telemetryConsentUsageTitle => 'Sử dụng và hiệu năng';

  @override
  String get telemetryConsentUsageBody => 'Tính năng bạn dùng, thời gian khởi động ứng dụng và các yêu cầu bị lỗi.';

  @override
  String get telemetryConsentAccountTitle => 'Không gửi thông tin tài khoản cho Google';

  @override
  String get telemetryConsentAccountBody => 'Báo cáo dùng mã định danh ứng dụng và thiết bị, không bao giờ gồm tên, email hay mã tài khoản của bạn.';

  @override
  String get telemetryConsentSettingsTitle => 'Đổi bất cứ lúc nào trong Cài đặt';

  @override
  String get telemetryConsentSettingsBody => 'Tùy chọn > Quyền riêng tư';

  @override
  String get telemetryConsentDetails => 'Dữ liệu được chia sẻ';

  @override
  String get settingsShareTelemetryDescription => 'Gửi dữ liệu sử dụng và báo cáo sự cố tới Google Firebase Analytics và Crashlytics để giúp chúng tôi sửa lỗi và cải thiện ứng dụng. Khi tắt, việc thu thập dừng lại và các báo cáo sự cố chưa gửi sẽ bị xóa.';

  @override
  String get settingsMastermindPushTitle => 'Thông báo hộp thư Mastermind';

  @override
  String get settingsMastermindPushUrgent => 'Thông báo khẩn của Mastermind';

  @override
  String get settingsMastermindPushDecision => 'Quyết định trong Mastermind';

  @override
  String get settingsMastermindPushFyi => 'Thông tin từ Mastermind';

  @override
  String get settingsMastermindPushLoadError => 'Không thể tải tùy chọn thông báo Mastermind.';

  @override
  String get settingsMastermindPushSaveError => 'Không thể lưu tùy chọn thông báo Mastermind.';

  @override
  String get settingsPushNotifications => 'Thông báo đẩy';

  @override
  String get settingsPushFirebaseDisclosure => 'Thông báo đẩy được gửi qua Google Firebase Cloud Messaging, dịch vụ này đăng ký thiết bị này với Firebase Installations. Việc này tạo một mã định danh bản cài đặt Firebase (Firebase Installation ID) và một mã thông báo đẩy cho thiết bị này; chúng tôi gắn mã thông báo đẩy với tài khoản của bạn để gửi thông báo cho bạn. Việc này tách biệt với lựa chọn phân tích của bạn. Tắt thông báo đẩy thì thiết bị này không còn được đăng ký nhận thông báo.';

  @override
  String get mastermindIrisChatSegment => 'Trò chuyện';

  @override
  String get mastermindIrisChatEmpty => 'Chưa có tin nhắn nào';

  @override
  String get mastermindIrisComposerPlaceholder => 'Nhắn cho Atlas';

  @override
  String get mastermindIrisSend => 'Gửi';

  @override
  String get mastermindIrisReceiptSending => 'Đang gửi';

  @override
  String get mastermindIrisReceiptQueued => 'Đang chờ';

  @override
  String get mastermindIrisReceiptSent => 'Đã gửi';

  @override
  String get mastermindIrisReceiptSeen => 'Đã xem';

  @override
  String get mastermindIrisReceiptFailed => 'Chưa gửi được';

  @override
  String get mastermindIrisRetry => 'Thử lại';

  @override
  String get mastermindIrisHidden => 'Tin nhắn đã ẩn';

  @override
  String get mastermindIrisTruncated => 'Mở trên Mac để xem phần còn lại.';

  @override
  String get mastermindIrisLoadEarlier => 'Tải tin cũ hơn';

  @override
  String get mastermindIrisKilledTitle => 'Iris đang tạm dừng';

  @override
  String get mastermindIrisKilledBody => 'Không thể gửi cho đến khi công tắc dừng được gỡ. Bạn vẫn đọc được cuộc trò chuyện.';

  @override
  String get mastermindIrisOffline => 'Không kết nối được Iris. Đang thử lại.';

  @override
  String get mastermindIrisRateLimited => 'Iris đang bận. Sẽ thử lại sau ít phút.';

  @override
  String get mastermindIrisAccessLost => 'Thiết bị này không dùng được Iris. Hãy kiểm tra đăng ký thiết bị.';

  @override
  String get mastermindIrisAuthorOwner => 'Chủ sở hữu';

  @override
  String get mastermindIrisAuthorAgent => 'Atlas';

  @override
  String get mastermindIrisAuthorSystem => 'Hệ thống';

  @override
  String get mastermindIrisRedactedPath => 'đường dẫn';

  @override
  String get mastermindIrisRedactedLink => 'liên kết';

  @override
  String mastermindIrisRedactedLinkHost(String host) {
    return 'liên kết: $host';
  }

  @override
  String get mastermindIrisRedactedSecret => 'bí mật đã ẩn';

  @override
  String get mastermindIrisRedactedId => 'mã định danh';

  @override
  String get mastermindIrisRedactedEmail => 'email';

  @override
  String get mastermindIrisRedactedNumber => 'số';

  @override
  String get mastermindIrisRedactedOther => 'đã ẩn';

  @override
  String mastermindIrisActivityCommands(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Đã chạy $count lệnh',
    );
    return '$_temp0';
  }

  @override
  String mastermindIrisActivityEdits(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Đã sửa $count tệp',
    );
    return '$_temp0';
  }

  @override
  String mastermindIrisActivitySearches(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Đã tìm $count lần',
    );
    return '$_temp0';
  }

  @override
  String mastermindIrisActivitySubagents(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Đã chạy $count tác tử phụ',
    );
    return '$_temp0';
  }

  @override
  String get mastermindIrisWhatNeedsMe => 'Việc cần tôi';

  @override
  String mastermindIrisCountUrgent(int count) {
    return '$count khẩn';
  }

  @override
  String mastermindIrisCountSoon(int count) {
    return '$count sắp đến hạn';
  }

  @override
  String mastermindIrisCountFyi(int count) {
    return '$count để biết';
  }

  @override
  String mastermindIrisCountOther(int count) {
    return '$count khác';
  }

  @override
  String get mastermindIrisNothingNeedsYou => 'Hiện không có việc gì cần bạn';

  @override
  String mastermindIrisRoleLine(String role, String status) {
    return '$role: $status';
  }

  @override
  String get mastermindIrisRoleArmed => 'sẵn sàng';

  @override
  String get mastermindIrisRoleRunning => 'đang chạy';

  @override
  String get mastermindIrisRoleStalled => 'bị kẹt';

  @override
  String get mastermindIrisRoleIdle => 'đang rảnh';

  @override
  String get mastermindIrisUseRecommendations => 'Dùng đề xuất';

  @override
  String get mastermindIrisUseRecommendationsDescription => 'Gửi câu trả lời được đề xuất cho từng yêu cầu bên dưới. Mỗi câu trả lời có thể hoàn tác trên thẻ của nó trong vài giây.';

  @override
  String mastermindIrisUseRecommendationsConfirm(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Gửi $count câu trả lời',
    );
    return '$_temp0';
  }

  @override
  String get mastermindIrisRecommendationQueued => 'Đang gửi. Hoàn tác trên thẻ.';

  @override
  String get mastermindIrisRecommendationSkipped => 'Đã bỏ qua: đã được trả lời hoặc đang tắt trả lời';

  @override
  String mastermindIrisRecommendationsResult(int sent, int total) {
    return 'Đã gửi $sent/$total';
  }

  @override
  String get mastermindIrisDone => 'Xong';

  @override
  String mastermindIrisUseRecommendationsOthers(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '+$count lựa chọn khác',
    );
    return '$_temp0';
  }

  @override
  String get mastermindIrisNotIncludedTitle => 'Không gồm trong lô: hãy trả lời từng câu';

  @override
  String get mastermindIrisNotIncludedRisky => 'Cần phê duyệt trên thiết bị tin cậy';

  @override
  String get mastermindIrisNotIncludedIncomplete => 'Chưa đầy đủ: mở để đọc toàn bộ câu hỏi';

  @override
  String get mastermindRiskyComingSoon => 'Phê duyệt trên thiết bị tin cậy: sắp ra mắt';

  @override
  String get mastermindRiskyComingSoonHint => 'Câu hỏi này liên quan đến triển khai, chi tiêu, thông tin xác thực hoặc bảo mật. Chưa thể trả lời từ điện thoại.';

  @override
  String get mastermindIrisDevicesTitle => 'Thiết bị Iris';

  @override
  String get mastermindIrisDevicesAction => 'Thiết bị Iris';

  @override
  String get mastermindIrisDevicesEmpty => 'Chưa có thiết bị nào được đăng ký';

  @override
  String get mastermindIrisDevicesLoadFailed => 'Không tải được danh sách thiết bị. Hãy thử lại.';

  @override
  String get mastermindIrisDeviceStatusPending => 'Đang chờ xác nhận';

  @override
  String get mastermindIrisDeviceStatusConfirmed => 'Đã đăng ký';

  @override
  String get mastermindIrisDeviceStatusExpired => 'Đã hết hạn';

  @override
  String get mastermindIrisDeviceStatusRevoked => 'Đã thu hồi';

  @override
  String get mastermindIrisDeviceQa => 'QA';

  @override
  String mastermindIrisDeviceFingerprint(String prefix) {
    return 'Khóa $prefix';
  }

  @override
  String get mastermindIrisRevoke => 'Thu hồi';

  @override
  String get mastermindIrisRevokeConfirm => 'Nhấn lần nữa để thu hồi';

  @override
  String get mastermindIrisEnrol => 'Đăng ký thiết bị này';

  @override
  String get mastermindIrisEnrolUnavailable => 'Bản dựng này chưa thể tạo khóa thiết bị.';

  @override
  String get mastermindIrisEnrolCode => 'Mã đăng ký';

  @override
  String mastermindIrisEnrolInstructions(String prefix) {
    return 'Mở trang đăng ký Iris và xác nhận bằng passkey của bạn. Hãy kiểm tra khóa bắt đầu bằng $prefix.';
  }

  @override
  String get mastermindIrisEnrolWaiting => 'Đang chờ bạn xác nhận. Mã hết hạn sau 15 phút.';

  @override
  String get mastermindIrisEnrolConfirmed => 'Thiết bị này đã được đăng ký.';

  @override
  String get mastermindIrisEnrolExpired => 'Mã đã hết hạn. Hãy bắt đầu lại để nhận mã mới.';

  @override
  String get mastermindIrisEnrolFailed => 'Không thể bắt đầu đăng ký. Hãy thử lại.';

  @override
  String get mastermindIrisEnrolLimit => 'Có quá nhiều lượt đăng ký hoặc thiết bị đang chờ. Hãy thử lại sau.';

  @override
  String get mastermindIrisEnrolAgain => 'Đăng ký lại bằng khóa mới';

  @override
  String get mastermindIrisUnlockReason => 'Mở khóa Iris để đọc hộp thư';

  @override
  String get mastermindIrisConfirmReason => 'Xác nhận thao tác Iris này';

  @override
  String get mastermindIrisDeviceLocked => 'Iris đang bị khóa trên thiết bị này. Ứng dụng sẽ hỏi mở khóa lại sau vài phút.';

  @override
  String get mastermindIrisDeviceLockedEnrol => 'Nếu lỗi này lặp lại, hãy đăng ký lại bằng khóa mới.';

  @override
  String get mastermindIrisDeviceRevoked => 'Thiết bị này đã bị gỡ khỏi Iris. Hãy đăng ký lại để tiếp tục sử dụng.';

  @override
  String get mastermindIrisEnrolAgainAction => 'Đăng ký lại';

  @override
  String get mastermindIrisClockSkew => 'Hãy kiểm tra đồng hồ thiết bị. Giờ không khớp với Iris.';

  @override
  String get mastermindIrisEnrolCodeConflict => 'Mã này đang được dùng. Hãy thử lại.';

  @override
  String get mastermindIrisEnrolDeviceConflict => 'Khóa này đã được đăng ký. Hãy đăng ký lại bằng khóa mới.';

  @override
  String get mastermindIrisRelayStopped => 'Relay đã dừng. Hãy nhờ chủ sở hữu khôi phục.';

  @override
  String get mastermindIrisDevicesUnavailable => 'Danh sách thiết bị chưa khả dụng. Bạn vẫn có thể đăng ký thiết bị này.';

  @override
  String get mastermindIrisDeviceCurrent => 'Thiết bị này';

  @override
  String get mastermindIrisSendDisabled => 'Hiện chưa thể gửi tin nhắn đến Iris';

  @override
  String get mastermindIrisWritesOff => 'Sắp có thể gửi tin nhắn đến Iris';

  @override
  String get mastermindIrisWritesNeedEnrol => 'Hãy đăng ký thiết bị này để gửi tin nhắn.';

  @override
  String get mastermindAskCardTierDecision => 'Cần quyết định';

  @override
  String get mastermindAskCardTierFyi => 'Để biết';

  @override
  String mastermindAskCardDue(String when) {
    return 'Hạn $when';
  }

  @override
  String get mastermindAskCardOverdue => 'Quá hạn';

  @override
  String get mastermindAskCardReversible => 'Có thể hoàn tác';

  @override
  String get mastermindAskCardOneWay => 'Một chiều';

  @override
  String get mastermindAskCardNeedsBiometric => 'Cần Face ID hoặc vân tay';

  @override
  String get mastermindAskCardExpired => 'Đã hết hạn';

  @override
  String get mastermindAskCardAnsweredDiscord => 'Đã trả lời trên Discord';

  @override
  String get mastermindAskCardAnsweredAgent => 'Đã được tác tử trả lời';

  @override
  String get mastermindAskCardIncomplete => 'Thẻ thiếu nội dung';

  @override
  String get mastermindAskCardIncompleteMessage => 'Bên đăng chỉ gửi một phần của yêu cầu này. Đã tắt trả lời một chạm. Hãy mở câu hỏi đầy đủ, hoặc trả lời bằng lời của bạn.';

  @override
  String get mastermindAskCardExpiredMessage => 'Yêu cầu này đã hết hạn nên không thể trả lời nữa.';

  @override
  String get mastermindAskCardOpenFull => 'Mở câu hỏi đầy đủ';

  @override
  String get mastermindAskCardReplyInWords => 'Trả lời bằng lời của bạn';

  @override
  String get mastermindAskCardAnswerWithBiometric => 'Mở để trả lời bằng Face ID';

  @override
  String get mastermindAskCardShowFullText => 'Xem toàn văn';

  @override
  String get mastermindAskCardHideFullText => 'Thu gọn';

  @override
  String mastermindAskCardMoreOptions(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '+$count lựa chọn khác',
    );
    return '$_temp0';
  }

  @override
  String get mastermindAskCardFewerOptions => 'Ẩn bớt lựa chọn';

  @override
  String mastermindAskCardOptionCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count lựa chọn',
    );
    return '$_temp0';
  }

  @override
  String mastermindAskCardRecommendedOption(String option) {
    return 'Đề xuất: $option';
  }

  @override
  String mastermindAskCardRecommendedWhy(String option, String why) {
    return 'Đề xuất: $option. $why';
  }

  @override
  String get mastermindInboxTierUrgent => 'Khẩn cấp';

  @override
  String get mastermindInboxTierDecision => 'Cần bạn quyết định';

  @override
  String get mastermindInboxTierFyi => 'Để bạn biết';

  @override
  String mastermindInboxTierHeading(String tier, int count) {
    return '$tier, $count việc';
  }

  @override
  String mastermindInboxTierShowAll(int count) {
    return 'Xem tất cả ($count)';
  }

  @override
  String get mastermindInboxTierShowLess => 'Thu gọn';

  @override
  String get mastermindInboxTierJump => 'Cuộn tới mục này';

  @override
  String get mastermindUndoWindow => 'Thời gian hoàn tác';

  @override
  String get mastermindUndoOff => 'Tắt';

  @override
  String mastermindUndoSeconds(int seconds) {
    return '$seconds giây';
  }

  @override
  String get mastermindReplySendNow => 'Gửi ngay';

  @override
  String get settingsPushSummary => 'Nhận thông báo trên thiết bị này';

  @override
  String get settingsTelemetrySummary => 'Giúp cải thiện ứng dụng';

  @override
  String get settingsStorageSummary => 'Quản lý dữ liệu trên thiết bị này';

  @override
  String get settingsLearnMore => 'Tìm hiểu thêm';

  @override
  String get assistantVoiceMessagePrompt => 'Hãy nghe tin nhắn thoại này và trả lời.';

  @override
  String get notificationsUnreadLabel => 'Chưa đọc';

  @override
  String get mailAttachments => 'Tệp đính kèm';

  @override
  String mailAttachmentsTab(int count) {
    return 'Tệp đính kèm ($count)';
  }

  @override
  String get mailConversation => 'Cuộc trò chuyện';

  @override
  String get mailThreadActions => 'Thao tác cuộc trò chuyện';

  @override
  String get mailPaneResize => 'Đổi kích thước danh sách và khung đọc';

  @override
  String get mailNoAttachments => 'Không có tệp đính kèm';

  @override
  String get mailMember => 'Thành viên';

  @override
  String get mailReceived => 'Đã nhận';

  @override
  String get mailReplyToMessage => 'Trả lời thư này';

  @override
  String get mailReplyTo => 'Trả lời đến';

  @override
  String get mailMessageId => 'Mã thư';

  @override
  String get mailInReplyTo => 'Trả lời cho';

  @override
  String get mailOriginalRecipient => 'Người nhận ban đầu';

  @override
  String get mailTechnicalHeaders => 'Tiêu đề kỹ thuật';

  @override
  String get mailDateUnavailable => 'Không có ngày gửi';

  @override
  String get mailMarkRead => 'Đánh dấu đã đọc';

  @override
  String get mailFrom => 'Từ';

  @override
  String mailThreadMessageCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count thư',
    );
    return '$_temp0';
  }

  @override
  String mailAttachmentCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count tệp đính kèm',
    );
    return '$_temp0';
  }

  @override
  String get mailProfilesRetry => 'Không tải được tên · Thử lại';

  @override
  String get mailToMe => 'gửi tôi';

  @override
  String mailToRecipient(String name) {
    return 'gửi $name';
  }

  @override
  String get mailTimeJustNow => 'Vừa xong';

  @override
  String mailTimeMinutesAgo(int count) {
    return '$count phút trước';
  }

  @override
  String mailTimeHoursAgo(int count) {
    return '$count giờ trước';
  }

  @override
  String get mailFeedbackArchived => 'Đã lưu trữ';

  @override
  String get mailFeedbackTrashed => 'Đã chuyển vào thùng rác';

  @override
  String get mailFeedbackKeptNewMessage => 'Đã giữ lại: có thư mới';

  @override
  String get mailFilterUnread => 'Chưa đọc';

  @override
  String get mailQuickFilter => 'Lọc nhanh';

  @override
  String get mailMessageActions => 'Thao tác với thư';

  @override
  String get mailMarkInboxRead => 'Đánh dấu tất cả thư trong hộp thư đến là đã đọc';

  @override
  String get mailMarkArchiveRead => 'Đánh dấu tất cả thư lưu trữ là đã đọc';

  @override
  String get mailSynced => 'Đã đồng bộ';

  @override
  String get mailSyncing => 'Đang đồng bộ thay đổi';

  @override
  String get mailSyncFailed => 'Cần kiểm tra đồng bộ';

  @override
  String mailTagCount(int count) {
    return '$count nhãn';
  }

  @override
  String mailMessageCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count thư',
    );
    return '$_temp0';
  }

  @override
  String get mailUnknownSender => 'Người gửi không xác định';

  @override
  String get mailBlocked => 'Đã chặn';

  @override
  String get mailNoCustomLabels => 'Chưa có nhãn tùy chỉnh';

  @override
  String get fleetStatusNeedsUser => 'Cần bạn';

  @override
  String get fleetStatusRunning => 'Đang chạy';

  @override
  String get fleetStatusWaitingReview => 'Chờ duyệt';

  @override
  String get fleetStatusWaitingCi => 'CI';

  @override
  String get fleetStatusBlocked => 'Bị chặn';

  @override
  String get fleetStatusQueued => 'Đang chờ';

  @override
  String get fleetStatusDone => 'Hoàn tất';

  @override
  String get fleetStatusUnknown => 'Chưa có trạng thái';

  @override
  String get fleetOwnerUnowned => 'Chưa có người phụ trách';

  @override
  String get fleetEtaNone => 'Chưa có ETA';

  @override
  String get fleetUpdateNone => 'Chưa có cập nhật';

  @override
  String get fleetNeedsYouFallback => 'Đang chờ quyết định của bạn';

  @override
  String get fleetBlockedBy => 'Bị chặn bởi';

  @override
  String get fleetFieldStatus => 'Trạng thái';

  @override
  String get fleetFieldOwner => 'Người phụ trách';

  @override
  String get fleetFieldEta => 'ETA';

  @override
  String get fleetFieldUpdated => 'Cập nhật';

  @override
  String get fleetLinksTitle => 'Liên kết';

  @override
  String get fleetLinkPr => 'PR';

  @override
  String get fleetLinkCommit => 'Commit';

  @override
  String get fleetLinkThread => 'Luồng';

  @override
  String get fleetLinkCopied => 'Đã sao chép';

  @override
  String get fleetStale => 'Cũ';

  @override
  String get fleetJustNow => 'Vừa xong';

  @override
  String fleetSpanMinutes(int count) {
    return '${count}p';
  }

  @override
  String fleetSpanHours(int count) {
    return '${count}g';
  }

  @override
  String fleetSpanDays(int count) {
    return '${count}n';
  }

  @override
  String fleetUpdatedAgo(String span) {
    return '$span trước';
  }

  @override
  String fleetEtaIn(String span) {
    return 'sau $span';
  }

  @override
  String fleetEtaOverdueBy(String span) {
    return 'quá hạn $span';
  }

  @override
  String fleetBlockedByTasks(int count) {
    return '$count tác vụ đang chặn';
  }

  @override
  String financeSearchNoResults(String query) {
    return 'Không có kết quả cho “$query”';
  }

  @override
  String get financeFiltersHideResults => 'Bộ lọc đang ẩn mọi giao dịch trong kỳ này.';

  @override
  String get financeGroupTransactionsBy => 'Nhóm giao dịch theo';

  @override
  String get financeClearFilters => 'Xóa bộ lọc';

  @override
  String financeNoTransactionsInPeriod(String period) {
    return 'Không có giao dịch trong $period';
  }

  @override
  String get financePeriodWeek => 'Tuần';

  @override
  String get financePeriodYear => 'Năm';

  @override
  String get financePreviousPeriod => 'Kỳ trước';

  @override
  String get financeNextPeriod => 'Kỳ sau';

  @override
  String get financePeriodChart => 'Tiền vào và ra theo ngày';

  @override
  String financeBudgetPerDay(String amount) {
    return '$amount/ngày';
  }

  @override
  String get financeBudgetPerDayLabel => 'Mỗi ngày';

  @override
  String get financeBudgetSpent => 'Đã chi';

  @override
  String get financeBudgetRemaining => 'Còn lại';

  @override
  String get financeBudgetOnTrack => 'Đúng kế hoạch';

  @override
  String get financeBudgetNearLimit => 'Sắp chạm hạn mức';

  @override
  String get financeBudgetOverLabel => 'Vượt ngân sách';

  @override
  String get financeBudgetPeriod => 'Kỳ';

  @override
  String get financeInvoices => 'Hóa đơn';

  @override
  String get financeInvoice => 'Hóa đơn';

  @override
  String get financeInvoiceSubscriptions => 'Đăng ký';

  @override
  String get financeInvoiceNew => 'Hóa đơn mới';

  @override
  String get financeInvoiceSubscriptionNew => 'Thu phí đăng ký';

  @override
  String get financeInvoiceCurrencyRefused => 'Hóa đơn giữ nguyên loại tiền tệ. Hãy chọn ví cùng loại tiền tệ.';

  @override
  String get financeInvoiceEmpty => 'Không tìm thấy hóa đơn';

  @override
  String get financeInvoiceNoPending => 'Không tìm thấy khoản đăng ký chưa thanh toán';

  @override
  String get financeInvoiceContent => 'Nội dung hóa đơn';

  @override
  String get financeInvoiceNotes => 'Ghi chú';

  @override
  String get financeInvoiceCreator => 'Người tạo';

  @override
  String get financeInvoiceCustomer => 'Khách hàng';

  @override
  String get financeInvoiceNoCustomers => 'Không tìm thấy khách hàng';

  @override
  String get financeInvoiceNoStockRows => 'Sản phẩm này không có biến thể tồn kho khả dụng';

  @override
  String get financeInvoiceCoverage => 'Tháng áp dụng';

  @override
  String get financeInvoicePrepaidMonths => 'Số tháng trả trước';

  @override
  String get financeInvoiceTuitionOwedTitle => 'Khách hàng này còn nợ học phí';

  @override
  String get financeInvoiceTuitionOwedDescription => 'Hóa đơn thông thường không gắn với lớp hay tháng học phí nên sẽ không tất toán học phí này. Hãy dùng hóa đơn theo lớp.';

  @override
  String get financeInvoiceTuitionOwedAction => 'Hóa đơn theo lớp';

  @override
  String financeInvoiceMonths(int count) {
    return '$count tháng';
  }

  @override
  String get financeInvoiceAddProduct => 'Thêm sản phẩm';

  @override
  String get financeInvoiceDelete => 'Xóa hóa đơn';

  @override
  String get financeInvoiceUnconfirmed => 'Chưa xác nhận được việc lưu. Hãy kiểm tra danh sách hóa đơn trước khi thử lại.';

  @override
  String get financeReports => 'Báo cáo';

  @override
  String get financeReportNetMovement => 'Biến động ròng lũy kế';

  @override
  String get financeReportUncategorized => 'Chưa phân loại';

  @override
  String get financeReportUnavailable => 'Không thể tải báo cáo. Hãy thử khoảng thời gian ngắn hơn.';

  @override
  String financeReportByCategory(String kind) {
    return '$kind theo danh mục';
  }

  @override
  String get financeExportReady => 'Tệp CSV đã sẵn sàng.';

  @override
  String get financeExportTransactions => 'Xuất giao dịch';

  @override
  String get financeExportTransactionsDescription => 'Tạo tệp CSV theo tìm kiếm và bộ lọc hiện tại.';

  @override
  String get financeShareCsv => 'Chia sẻ tệp CSV';

  @override
  String get financeImportMoneyLover => 'Nhập từ Money Lover';

  @override
  String get financeImportConfirm => 'Nhập giao dịch';

  @override
  String get financeImportHelp => 'Chọn tệp xuất Money Lover tối đa 5 MB và 10.000 giao dịch.';

  @override
  String get financeImportDelimiter => 'Dấu phân cách';

  @override
  String get financeImportTab => 'Tab';

  @override
  String get financeImportComma => 'Dấu phẩy';

  @override
  String get financeImportSemicolon => 'Dấu chấm phẩy';

  @override
  String get financeImportPickFile => 'Chọn tệp';

  @override
  String financeImportPreview(int count) {
    return '$count giao dịch đã sẵn sàng';
  }

  @override
  String get financeImportInvalid => 'Kiểm tra định dạng tệp, dấu phân cách và giới hạn số dòng.';

  @override
  String get financeImportWalletMismatch => 'Tạo hoặc đổi tên ví để mỗi ví trong tệp khớp với một ví trong không gian làm việc có cùng loại tiền.';

  @override
  String get financeImportUnconfirmed => 'Kiểm tra sổ giao dịch trước khi nhập lại.';

  @override
  String financeImportResult(int imported, int total) {
    return 'Đã nhập $imported trong số $total giao dịch';
  }

  @override
  String get financeCreator => 'Người tạo';

  @override
  String get financeNoCreators => 'Chưa có người tạo giao dịch';

  @override
  String get financeUnknownCreator => 'Không rõ người tạo';

  @override
  String get financeCustomDateRange => 'Khoảng ngày tùy chỉnh';

  @override
  String get financeStartDate => 'Ngày bắt đầu';

  @override
  String get financeEndDate => 'Ngày kết thúc';

  @override
  String get financeWalletInterest => 'Theo dõi tiền lãi';

  @override
  String get financeInterestEnable => 'Bật theo dõi tiền lãi';

  @override
  String get financeInterestSettings => 'Cài đặt tiền lãi';

  @override
  String get financeInterestOff => 'Theo dõi tiền lãi đang tắt';

  @override
  String get financeInterestProvider => 'Nhà cung cấp';

  @override
  String get financeInterestTier => 'Hạng ZaloPay';

  @override
  String get financeInterestStandard => 'Tiêu chuẩn';

  @override
  String get financeInterestGold => 'Vàng';

  @override
  String get financeInterestDiamond => 'Kim cương';

  @override
  String get financeInterestWalletCreation => 'Ngày tạo ví';

  @override
  String get financeInterestOngoing => 'Đang tiếp tục';

  @override
  String get financeInterestClearStart => 'Xóa ngày bắt đầu';

  @override
  String get financeInterestClearEnd => 'Xóa ngày kết thúc';

  @override
  String get financeInterestAddRate => 'Thêm lãi suất';

  @override
  String get financeInterestAnnualRate => 'Lãi suất hằng năm (%)';

  @override
  String get financeInterestEffectiveDate => 'Ngày hiệu lực';

  @override
  String get financeInterestRemove => 'Xóa theo dõi tiền lãi';

  @override
  String get financeInterestRemoveDescription => 'Thao tác này sẽ xóa cài đặt theo dõi và lịch sử lãi suất của ví.';

  @override
  String get financeInterestPaused => 'Đã tạm dừng theo dõi';

  @override
  String get financeInterestPause => 'Tạm dừng theo dõi';

  @override
  String get financeInterestResume => 'Tiếp tục theo dõi';

  @override
  String get financeInterestUnconfirmed => 'Làm mới cài đặt tiền lãi để kiểm tra thay đổi đã được lưu chưa.';

  @override
  String get financeInterestMonthToDate => 'Từ đầu tháng';

  @override
  String get financeInterestYearToDate => 'Từ đầu năm';

  @override
  String get financeInterestTotal => 'Tiền lãi đã nhận';

  @override
  String get financeInterestProjection => 'Tiền lãi dự kiến';

  @override
  String get financeInterestHistorical => 'Tính tiền lãi quá khứ';

  @override
  String get financeInterestRateHistory => 'Lịch sử lãi suất';

  @override
  String financeInterestPercent(num rate) {
    return '$rate%';
  }

  @override
  String financeInterestDays(int count) {
    return '$count ngày';
  }

  @override
  String get financeCheckpointReviewed => 'Đã kiểm tra';

  @override
  String get financeCheckpointNeedsReview => 'Cần kiểm tra';

  @override
  String get financeCheckpointMarkReviewed => 'Đánh dấu đã kiểm tra';

  @override
  String get financeCheckpointReopen => 'Mở lại';

  @override
  String get financeCheckpointReviewChanged => 'Mốc kiểm tra đã thay đổi. Hãy kiểm tra số dư mới nhất.';

  @override
  String get financeInvoiceReports => 'Báo cáo hóa đơn';

  @override
  String financeInvoiceReportCount(int count) {
    return '$count hóa đơn';
  }

  @override
  String get financeInvoiceByWallet => 'Theo ví';

  @override
  String get financeInvoiceByCreator => 'Theo người tạo';

  @override
  String get financeReportRatesMissing => 'Chưa có tỷ giá cho báo cáo này.';

  @override
  String get financeReportConverted => 'Ước tính. Một số khoản được quy đổi từ loại tiền khác.';

  @override
  String get financeExportInvoices => 'Xuất hóa đơn';

  @override
  String get financeInvoiceShareFile => 'Chia sẻ tệp';

  @override
  String get financeInvoiceExportFormat => 'Định dạng tệp';

  @override
  String get financeInvoiceExportError => 'Không thể xuất tất cả hóa đơn. Thu hẹp tìm kiếm rồi thử lại.';

  @override
  String get financeCreditSummary => 'Tóm tắt tín dụng';

  @override
  String get financeCreditLimit => 'Hạn mức tín dụng';

  @override
  String get financeCreditAvailable => 'Hạn mức khả dụng';

  @override
  String get financeCreditOutstanding => 'Tổng dư nợ';

  @override
  String get financeCreditStatementBalance => 'Dư nợ sao kê';

  @override
  String get financeCreditCurrentActivity => 'Giao dịch kỳ hiện tại';

  @override
  String financeCreditUtilization(int percent) {
    return 'Đã dùng $percent% hạn mức';
  }

  @override
  String get financeCreditNextStatement => 'Kỳ sao kê tiếp theo';

  @override
  String get financeCreditPaymentDue => 'Hạn thanh toán tiếp theo';

  @override
  String get financeCreditCharge => 'Ghi nhận giao dịch mua';

  @override
  String get financeCreditPayment => 'Ghi nhận thanh toán thẻ';

  @override
  String get financeCreditRefund => 'Ghi nhận hoàn tiền';

  @override
  String get financeInvoiceManualSubscription => 'Đăng ký mới';

  @override
  String get financeInvoiceNoEligibleGroups => 'Không có nhóm đủ điều kiện trong tháng này';

  @override
  String get financeInvoiceMoveWallet => 'Đổi ví hóa đơn';

  @override
  String financeInvoiceMoveCurrency(String currency) {
    return 'Số tiền trên hóa đơn giữ nguyên giá trị số và dùng $currency.';
  }

  @override
  String get financeInvoiceHistory => 'Lịch sử hóa đơn';

  @override
  String get financeInvoiceNoHistory => 'Chưa có lịch sử hóa đơn';

  @override
  String get financeInvoiceRestore => 'Khôi phục hóa đơn';

  @override
  String get financeInvoiceRestoreHelp => 'Khôi phục hóa đơn và các bản ghi liên kết từ bản lưu khôi phục.';

  @override
  String get financeInvoiceRestoreError => 'Không thể khôi phục hóa đơn. Hãy xem lịch sử mới nhất.';

  @override
  String get financeInvoiceDeletedOnly => 'Đã xóa';

  @override
  String get financeInvoiceCreatedEvent => 'Đã tạo';

  @override
  String get financeInvoiceUpdatedEvent => 'Đã cập nhật';

  @override
  String get financeInvoiceRestoredEvent => 'Đã khôi phục';

  @override
  String get financeFeeLocks => 'Chốt học phí';

  @override
  String get financeFeeLocksEmpty => 'Không có bản ghi học phí trong tháng này';

  @override
  String get financeFeeLockDraft => 'Bản nháp';

  @override
  String get financeFeeLockLocked => 'Đã chốt';

  @override
  String get financeFeeLockNone => 'Chưa có bản nháp';

  @override
  String get financeFeeLockConfirm => 'Chốt học phí';

  @override
  String get financeFeeLockConfirmHelp => 'Lưu bản chụp bất biến của bản nháp hiện tại.';

  @override
  String get financeFeeLockChanged => 'Làm mới bản chốt học phí trước khi thử lại.';

  @override
  String get financeFeeLockNotesPlaceholder => 'Thêm ghi chú nếu cần';

  @override
  String get financeFeeLockReasonPlaceholder => 'Giải thích lý do thay đổi';

  @override
  String get financeFeeLockReason => 'Lý do';

  @override
  String get financeFeeLockSessions => 'Số buổi tính phí';

  @override
  String get financeFeeLockNoLines => 'Chưa có dòng học phí được cấu hình cho học viên này';

  @override
  String get financePeriodDay => 'Ngày';

  @override
  String get financePeriodCustom => 'Tùy chỉnh';

  @override
  String get financeCheckpointsMismatched => 'Lệch';

  @override
  String get financeCheckpointsUnchecked => 'Chưa kiểm';

  @override
  String get financeCheckpointsArchived => 'Đã lưu trữ';

  @override
  String get financeCheckpointsBalanced => 'Khớp';

  @override
  String financeCheckpointsCheckedOn(String date) {
    return 'Kiểm $date';
  }

  @override
  String get financeCheckpointsSort => 'Sắp xếp ví';

  @override
  String get financeCheckpointsSortName => 'Tên';

  @override
  String get financeCheckpointsSortVariance => 'Chênh lệch lớn nhất';

  @override
  String get financeCheckpointsSortLastChecked => 'Lâu chưa kiểm nhất';

  @override
  String get financeCheckpointsNoMatches => 'Không có ví phù hợp bộ lọc';

  @override
  String financeCheckpointsLedgerPreview(String ledger, String variance) {
    return 'Sổ sách $ledger · Chênh lệch $variance';
  }

  @override
  String get financeWalletArchive => 'Lưu trữ';

  @override
  String get financeWalletRestore => 'Khôi phục';

  @override
  String financeWalletArchivedToast(String wallet) {
    return 'Đã lưu trữ $wallet';
  }

  @override
  String financeWalletRestoredToast(String wallet) {
    return 'Đã khôi phục $wallet';
  }

  @override
  String get financeUndo => 'Hoàn tác';

  @override
  String get settingsWorkspaceMembersSearchPlaceholder => 'Tìm thành viên';

  @override
  String get settingsWorkspaceMembersRolesSection => 'Vai trò';

  @override
  String get settingsWorkspaceMembersRolesSaved => 'Đã cập nhật vai trò';

  @override
  String get settingsWorkspaceMembersNoRoles => 'Chưa được gán vai trò';

  @override
  String get settingsWorkspaceMembersRevokeTitle => 'Thu hồi lời mời';

  @override
  String settingsWorkspaceMembersRevokeMessage(String email) {
    return '$email sẽ không thể tham gia bằng lời mời này nữa.';
  }

  @override
  String settingsWorkspaceMembersLinkUsage(String uses, String expiry) {
    return '$uses lượt dùng · $expiry';
  }

  @override
  String settingsWorkspaceMembersLinkExpires(String date) {
    return 'Hết hạn $date';
  }

  @override
  String get settingsWorkspaceRolesSearchPlaceholder => 'Tìm vai trò';

  @override
  String get settingsWorkspaceRolesSelectGroup => 'Chọn tất cả';

  @override
  String get settingsWorkspaceRolesClearGroup => 'Bỏ chọn tất cả';

  @override
  String get settingsWorkspaceRolesAdminNote => 'Quản trị viên có mọi quyền trong không gian làm việc này.';

  @override
  String settingsWorkspaceRolesMembersIncomplete(int added, int total) {
    return 'Đã thêm $added trong số $total thành viên mới trước khi có lỗi. Hãy lưu lại để hoàn tất.';
  }

  @override
  String get settingsWorkspaceSecretsReveal => 'Hiện giá trị';

  @override
  String get settingsWorkspaceSecretsHide => 'Ẩn giá trị';

  @override
  String get settingsWorkspaceSecretsCopied => 'Đã sao chép giá trị bí mật';

  @override
  String get settingsWorkspaceDangerZone => 'Vùng nguy hiểm';

  @override
  String get settingsWorkspaceDeleteTitle => 'Xóa không gian làm việc';

  @override
  String get settingsWorkspaceDeleteAction => 'Xóa vĩnh viễn';

  @override
  String get settingsWorkspaceDeleteWarningTitle => 'Không thể hoàn tác';

  @override
  String settingsWorkspaceDeleteConsequenceData(String name) {
    return '$name cùng toàn bộ công việc, tài liệu, dữ liệu tài chính, tệp và cài đặt sẽ bị xóa vĩnh viễn.';
  }

  @override
  String get settingsWorkspaceDeleteConsequenceMembers => 'Mọi thành viên mất quyền truy cập; lời mời và liên kết mời đang chờ sẽ ngừng hoạt động.';

  @override
  String get settingsWorkspaceDeleteConsequenceFinal => 'Không gian làm việc đã xóa không thể khôi phục.';

  @override
  String settingsWorkspaceDeleteConfirmLabel(String name) {
    return 'Nhập $name để xác nhận';
  }

  @override
  String get settingsWorkspaceDeleteMismatch => 'Tên không khớp với không gian làm việc này.';

  @override
  String get settingsWorkspaceDeleteProtected => 'Không gian làm việc này đang bị khóa xóa.';

  @override
  String get settingsWorkspaceDeleteSubscription => 'Hãy xử lý gói trả phí hoặc thanh toán chưa xác minh trước khi xóa không gian làm việc này.';

  @override
  String get settingsWorkspaceDeleteOwnerOnly => 'Chỉ chủ sở hữu mới có thể xóa không gian làm việc này.';

  @override
  String get settingsWorkspaceDeleteNotFound => 'Không gian làm việc này không còn tồn tại.';

  @override
  String get settingsWorkspaceDeleteUnavailable => 'Hiện chưa thể xóa không gian làm việc. Vui lòng thử lại sau.';

  @override
  String settingsWorkspaceDeleted(String name) {
    return 'Đã xóa $name';
  }

  @override
  String get assistantLiveFailurePaused => 'Live voice đang tạm dừng. Bạn vẫn có thể nhắn tin với Mira.';

  @override
  String get assistantLiveFailureDailyLimit => 'Bạn đã dùng hết thời lượng Live miễn phí hôm nay. Hạn mức sẽ đặt lại vào ngày mai.';

  @override
  String get assistantLiveFailureBusy => 'Một cuộc gọi Live khác vẫn đang mở. Hãy kết thúc cuộc gọi đó rồi thử lại.';

  @override
  String get assistantLiveFailureCredits => 'Không đủ tín dụng AI cho Live. Hãy nạp thêm hoặc đổi nguồn tín dụng.';

  @override
  String get assistantLiveFailureCreditsNoTopUp => 'Không đủ tín dụng AI cho Live. Hãy đổi nguồn tín dụng.';

  @override
  String get assistantLiveFailureNotAllowed => 'Gói của không gian làm việc này chưa bao gồm Live.';

  @override
  String get assistantLiveFailureSignedOut => 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để dùng Live.';

  @override
  String get assistantLiveFailureOffline => 'Bạn đang ngoại tuyến. Hãy kiểm tra kết nối rồi thử lại.';

  @override
  String get assistantLiveFailureTimeout => 'Mira phản hồi quá lâu. Hãy thử lại sau giây lát.';

  @override
  String get assistantLiveFailureServer => 'Dịch vụ giọng nói của Mira gặp sự cố. Hãy thử lại sau giây lát.';

  @override
  String get assistantLiveFailureDropped => 'Kết nối bị gián đoạn. Mira đang kết nối lại.';

  @override
  String get assistantLiveFailureMicrophone => 'Quyền micro đang tắt. Hãy bật trong Cài đặt để trò chuyện với Mira.';

  @override
  String get assistantLiveFailureCamera => 'Quyền camera đang tắt. Hãy bật trong Cài đặt để chia sẻ video.';

  @override
  String get assistantLiveFailureNoWorkspace => 'Hãy chọn một không gian làm việc để bắt đầu Live.';

  @override
  String get assistantLiveFailureUnknown => 'Mira chưa thể bắt đầu cuộc gọi. Hãy thử lại sau giây lát.';

  @override
  String get assistantLiveOpenSettings => 'Cài đặt';

  @override
  String get assistantLiveCallListening => 'Đang nghe';

  @override
  String get assistantLiveCallSpeaking => 'Đang nói';

  @override
  String get assistantReplyFailedOffline => 'Bạn đang ngoại tuyến. Tin nhắn đã được lưu; hãy thử lại khi có mạng.';

  @override
  String get assistantReplyFailedTimeout => 'Mira phản hồi quá lâu. Tin nhắn của bạn đã được lưu.';

  @override
  String get assistantReplyFailedSignedOut => 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để tiếp tục trò chuyện.';

  @override
  String get assistantReplyFailedAccess => 'Mira chưa thể trả lời ở đây. Hãy kiểm tra tín dụng AI hoặc quyền truy cập không gian làm việc.';

  @override
  String get assistantReplyFailedPlan => 'Mô hình hoặc tính năng này cần gói cao hơn. Tin nhắn của bạn vẫn được giữ lại để đổi mô hình hoặc nâng cấp.';

  @override
  String get assistantReplyFailedPlanApple => 'Quyền truy cập hiện tại không bao gồm mô hình hoặc tính năng này. Tin nhắn của bạn vẫn được giữ lại để đổi mô hình.';

  @override
  String get assistantReplyFailedCredits => 'Bạn đã dùng hết tín dụng AI khả dụng của không gian làm việc này. Tin nhắn của bạn vẫn được giữ lại để thử lại sau khi nạp thêm hoặc nâng cấp.';

  @override
  String get assistantReplyFailedCreditsApple => 'Bạn đã dùng hết tín dụng AI khả dụng của không gian làm việc này. Tin nhắn của bạn vẫn được giữ lại để thử lại khi có thêm tín dụng.';

  @override
  String get assistantReplyFailedDailyLimit => 'Bạn đã đạt giới hạn sử dụng AI hôm nay của gói hiện tại. Tin nhắn của bạn vẫn được giữ lại — hãy thử lại sau hoặc nâng cấp để có hạn mức cao hơn.';

  @override
  String get assistantReplyFailedDailyLimitApple => 'Bạn đã đạt giới hạn sử dụng AI hôm nay với quyền truy cập hiện tại. Tin nhắn của bạn vẫn được giữ lại để thử lại sau.';

  @override
  String get assistantReplyDeniedUpgradeAction => 'Nâng cấp';

  @override
  String get assistantReplyDeniedLearnMoreAction => 'Tìm hiểu thêm';

  @override
  String get assistantReplyDeniedInfoTitle => 'Vì sao yêu cầu này bị chặn';

  @override
  String get assistantReplyFailedBusy => 'Mira đang bận. Hãy đợi giây lát rồi thử lại.';

  @override
  String get assistantReplyFailedInterrupted => 'Mira chưa hoàn thành câu trả lời. Tin nhắn của bạn đã được lưu.';

  @override
  String get assistantReplyFailedServer => 'Máy chủ của Mira gặp sự cố. Tin nhắn của bạn đã được lưu.';

  @override
  String get assistantReplyFailedReload => 'Hãy tải lại cuộc trò chuyện để xem câu trả lời của Mira.';

  @override
  String get financeDebts => 'Nợ & cho vay';

  @override
  String get financeDebtNew => 'Khoản nợ hoặc cho vay mới';

  @override
  String get financeDebtEditTitle => 'Sửa khoản nợ hoặc cho vay';

  @override
  String get financeDebtTypeDebt => 'Khoản nợ';

  @override
  String get financeDebtTypeLoan => 'Cho vay';

  @override
  String get financeDebtTypesDebt => 'Khoản nợ';

  @override
  String get financeDebtTypesLoan => 'Cho vay';

  @override
  String get financeDebtsNetPosition => 'Chênh lệch ròng';

  @override
  String get financeDebtsYouOwe => 'Bạn nợ';

  @override
  String get financeDebtsOwedToYou => 'Người khác nợ bạn';

  @override
  String get financeDebtsEmpty => 'Chưa có khoản nợ hoặc cho vay';

  @override
  String get financeDebtsEmptyBody => 'Theo dõi tiền bạn nợ và tiền bạn cho vay, cùng tiến độ trả.';

  @override
  String get financeDebtsNoMatches => 'Không có khoản nào khớp bộ lọc';

  @override
  String get financeDebtStatus => 'Trạng thái';

  @override
  String get financeDebtStatusAll => 'Mọi trạng thái';

  @override
  String get financeDebtStatusActive => 'Đang mở';

  @override
  String get financeDebtStatusPaid => 'Đã trả xong';

  @override
  String get financeDebtStatusDefaulted => 'Vỡ nợ';

  @override
  String get financeDebtStatusCancelled => 'Đã hủy';

  @override
  String get financeDebtPrincipal => 'Tiền gốc';

  @override
  String get financeDebtAmountPaid => 'Đã trả';

  @override
  String get financeDebtInterestPaid => 'Lãi đã trả';

  @override
  String get financeDebtRemaining => 'Còn lại';

  @override
  String get financeDebtName => 'Tên';

  @override
  String get financeDebtNamePlaceholder => 'Vay mua xe';

  @override
  String get financeDebtNameRequired => 'Nhập tên';

  @override
  String get financeDebtCounterparty => 'Đối tác';

  @override
  String get financeDebtCounterpartyPlaceholder => 'Cá nhân hoặc tổ chức';

  @override
  String get financeDebtAmountPlaceholder => '0';

  @override
  String get financeDebtAmountRequired => 'Nhập số tiền lớn hơn 0';

  @override
  String get financeDebtInterestRate => 'Lãi suất (%/năm)';

  @override
  String get financeDebtInterestType => 'Cách tính lãi';

  @override
  String get financeDebtInterestSimple => 'Lãi đơn';

  @override
  String get financeDebtInterestCompound => 'Lãi kép';

  @override
  String financeDebtInterestValue(String rate, String type) {
    return '$rate%/năm · $type';
  }

  @override
  String get financeDebtDueDate => 'Hạn trả';

  @override
  String get financeDebtNoDueDate => 'Không có hạn';

  @override
  String financeDebtDueOn(String date) {
    return 'Hạn $date';
  }

  @override
  String get financeDebtOverdue => 'Quá hạn';

  @override
  String get financeDebtNoWallet => 'Không gắn ví';

  @override
  String get financeDebtDescriptionPlaceholder => 'Điều khoản hoặc ghi chú';

  @override
  String financeDebtRepaid(String percent) {
    return 'Đã trả $percent%';
  }

  @override
  String get financeDebtSaved => 'Đã lưu';

  @override
  String get financeDebtDeleted => 'Đã xóa';

  @override
  String financeDebtDeleteTitle(String name) {
    return 'Xóa $name?';
  }

  @override
  String get financeDebtDeleteBody => 'Không thể hoàn tác.';

  @override
  String get financeDebtStatusChanged => 'Đã cập nhật trạng thái';

  @override
  String get financeDebtMarkPaid => 'Đánh dấu đã trả xong';

  @override
  String get financeAnalytics => 'Phân tích';

  @override
  String get financeAnalyticsClosing => 'Số dư cuối kỳ';

  @override
  String get financeAnalyticsOpening => 'Số dư đầu kỳ';

  @override
  String get financeAnalyticsNetChange => 'Thay đổi ròng';

  @override
  String get financeAnalyticsBalanceTrend => 'Diễn biến số dư';

  @override
  String get financeAnalyticsByCategory => 'Theo danh mục';

  @override
  String financeAnalyticsShare(String percent) {
    return '$percent% tổng';
  }

  @override
  String get financeAnalyticsNoCategories => 'Không có giao dịch theo danh mục trong kỳ này';

  @override
  String get financeAnalyticsErrorRequest => 'Không đọc được dữ liệu phân tích cho kỳ này. Hãy cập nhật ứng dụng rồi thử lại.';

  @override
  String get financeAnalyticsErrorSession => 'Phiên đăng nhập đã hết hạn. Hãy đăng xuất rồi đăng nhập lại để xem phân tích.';

  @override
  String get financeAnalyticsErrorServer => 'Phân tích hiện không phản hồi. Hãy thử lại sau giây lát.';

  @override
  String get financeAnalyticsErrorUnknown => 'Không tải được phân tích. Hãy thử lại.';

  @override
  String get financeMoreLoadFailed => 'Không tải được dữ liệu tài chính. Hãy kiểm tra kết nối rồi thử lại.';

  @override
  String get financeReportsNeedWallet => 'Hãy thêm một ví để xem báo cáo.';

  @override
  String financeBudgetAlertOver(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count ngân sách đã vượt hạn mức',
    );
    return '$_temp0';
  }

  @override
  String financeBudgetAlertNear(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count ngân sách sắp chạm hạn mức',
    );
    return '$_temp0';
  }

  @override
  String financeBudgetAlertUsed(String name, String percent) {
    return '$name · đã dùng $percent%';
  }

  @override
  String get financeBudgetAlertView => 'Xem ngân sách';

  @override
  String get financeRecurringUpcoming => '30 ngày tới';

  @override
  String get financeRecurringAllRules => 'Tất cả quy tắc';

  @override
  String get financeRecurringExpectedIn => 'Dự kiến thu';

  @override
  String get financeRecurringExpectedOut => 'Dự kiến chi';

  @override
  String get financeRecurringNoneUpcoming => 'Không có khoản nào đến hạn trong 30 ngày tới';

  @override
  String get financePromotions => 'Khuyến mãi';

  @override
  String get financePromotion => 'Khuyến mãi';

  @override
  String get financePromotionNew => 'Khuyến mãi mới';

  @override
  String get financePromotionEdit => 'Sửa khuyến mãi';

  @override
  String get financePromotionsEmpty => 'Chưa có khuyến mãi';

  @override
  String get financePromotionsEmptyBody => 'Tạo mã giảm giá để áp dụng cho hóa đơn.';

  @override
  String get financePromotionName => 'Tên';

  @override
  String get financePromotionNamePlaceholder => 'Ưu đãi mùa xuân';

  @override
  String get financePromotionNameRequired => 'Nhập tên';

  @override
  String get financePromotionCode => 'Mã';

  @override
  String get financePromotionCodePlaceholder => 'XUAN10';

  @override
  String get financePromotionCodeRequired => 'Nhập mã';

  @override
  String get financePromotionDescriptionPlaceholder => 'Đối tượng và thời gian áp dụng';

  @override
  String get financePromotionPercent => 'Phần trăm';

  @override
  String get financePromotionAmount => 'Số tiền cố định';

  @override
  String get financePromotionValue => 'Mức giảm';

  @override
  String get financePromotionValueInvalid => 'Nhập mức giảm từ 0 đến 100%';

  @override
  String get financePromotionAmountInvalid => 'Nhập số tiền từ 0 trở lên';

  @override
  String get financePromotionMaxUses => 'Giới hạn lượt dùng';

  @override
  String get financePromotionMaxUsesPlaceholder => 'Không giới hạn';

  @override
  String get financePromotionMaxUsesInvalid => 'Nhập số nguyên lớn hơn 0';

  @override
  String financePromotionUses(int used, int max) {
    return 'Đã dùng $used/$max';
  }

  @override
  String financePromotionUsesUnlimited(int used) {
    return 'Đã dùng $used';
  }

  @override
  String get financePromotionUsedUp => 'Đã hết lượt';

  @override
  String get financePromotionSaved => 'Đã lưu khuyến mãi';

  @override
  String get financePromotionDeleted => 'Đã xóa khuyến mãi';

  @override
  String financePromotionDeleteTitle(String name) {
    return 'Xóa $name?';
  }

  @override
  String get financePromotionDeleteBody => 'Không thể hoàn tác.';

  @override
  String get financePromotionNone => 'Không áp dụng khuyến mãi';

  @override
  String get mastermindFleetAgeNow => 'vừa xong';

  @override
  String mastermindFleetAgeMinutes(int count) {
    return '$count phút trước';
  }

  @override
  String mastermindFleetAgeHours(int count) {
    return '$count giờ trước';
  }

  @override
  String mastermindFleetAgeDays(int count) {
    return '$count ngày trước';
  }

  @override
  String mastermindFleetUpdated(String age) {
    return 'Cập nhật $age';
  }

  @override
  String mastermindFleetStale(String age) {
    return 'Cập nhật đội máy lần cuối $age.';
  }

  @override
  String mastermindFleetRefreshFailed(String age) {
    return 'Không thể làm mới · đang hiển thị $age';
  }

  @override
  String mastermindFleetHeadlineNeedsYou(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count quyết định cần bạn',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetHeadlineFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count luồng lỗi hôm nay',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetHeadlineRunning(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count luồng đang chạy',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetHeadlineQuiet => 'Đội đang nghỉ';

  @override
  String get mastermindFleetMachinesOnline => 'Máy trực tuyến';

  @override
  String mastermindFleetMachinesValue(String online, String total) {
    return '$online/$total';
  }

  @override
  String get mastermindFleetOrchestratorWorking => 'Đang làm việc';

  @override
  String get mastermindFleetOrchestratorWaiting => 'Đang chờ';

  @override
  String get mastermindFleetOrchestratorIdle => 'Rảnh';

  @override
  String get mastermindFleetOrchestratorOffline => 'Ngoại tuyến';

  @override
  String get mastermindFleetStateRunning => 'Đang chạy';

  @override
  String get mastermindFleetStateWaiting => 'Đang chờ';

  @override
  String get mastermindFleetStateQueued => 'Xếp hàng';

  @override
  String get mastermindFleetStateIdle => 'Rảnh';

  @override
  String get mastermindFleetStateFailed => 'Lỗi';

  @override
  String get mastermindFleetNeedsYouTitle => 'Cần bạn';

  @override
  String get mastermindFleetSeeAll => 'Xem tất cả';

  @override
  String get mastermindFleetMachinesTitle => 'Máy';

  @override
  String mastermindFleetMachineActive(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count luồng hoạt động',
      zero: 'Không có luồng hoạt động',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetMachineOnline => 'Trực tuyến';

  @override
  String get mastermindFleetMachineStale => 'Lâu chưa thấy';

  @override
  String get mastermindFleetMachineOffline => 'Ngoại tuyến';

  @override
  String get mastermindFleetInboxEmpty => 'Không có gì cần bạn';

  @override
  String get mastermindFleetAnsweredTitle => 'Đã trả lời';

  @override
  String get mastermindFleetUrgent => 'Khẩn cấp';

  @override
  String get mastermindFleetHigh => 'Ưu tiên cao';

  @override
  String get mastermindFleetFyi => 'Để biết';

  @override
  String get mastermindFleetRecommended => 'Đề xuất';

  @override
  String mastermindFleetDue(String time) {
    return 'Hạn $time';
  }

  @override
  String get mastermindFleetApprove => 'Duyệt';

  @override
  String get mastermindFleetHold => 'Tạm giữ';

  @override
  String get mastermindFleetReply => 'Trả lời';

  @override
  String mastermindFleetReplyTitle(String name) {
    return 'Trả lời $name';
  }

  @override
  String get mastermindFleetReplyPlaceholder => 'Câu trả lời của bạn';

  @override
  String get mastermindFleetReplySend => 'Gửi';

  @override
  String get mastermindFleetAnswerApproved => 'Đã duyệt';

  @override
  String get mastermindFleetAnswerHeld => 'Đang tạm giữ';

  @override
  String get mastermindFleetAnswerReplied => 'Đã trả lời';

  @override
  String mastermindFleetAnswerWaiting(String name) {
    return 'Chờ $name nhận';
  }

  @override
  String mastermindFleetAnswerReceived(String name) {
    return '$name đã nhận';
  }

  @override
  String get mastermindFleetAnswerSending => 'Đang gửi';

  @override
  String get mastermindFleetAnswerNotSent => 'Chưa gửi được';

  @override
  String get mastermindFleetByMachine => 'Theo máy';

  @override
  String get mastermindFleetByProvider => 'Theo nhà cung cấp';

  @override
  String get mastermindFleetLanesEmpty => 'Không có luồng nào';

  @override
  String get mastermindFleetOtherProvider => 'Khác';

  @override
  String get mastermindFleetNotPublishedTitle => 'Đội chưa đồng bộ';

  @override
  String get mastermindFleetUnavailableTitle => 'Không thể kết nối với đội';

  @override
  String get mastermindFleetUnreadableTitle => 'Hãy cập nhật ứng dụng để đọc dữ liệu đội mới nhất';

  @override
  String get assistantLiveBlockedPlanShort => 'Có trong các gói trả phí';

  @override
  String get assistantLiveBlockedCreditsShort => 'Không đủ tín dụng AI';

  @override
  String get assistantLiveBlockedLimitShort => 'Đã đạt giới hạn Live';

  @override
  String get assistantLiveBlockedRoleShort => 'Hãy nhờ quản trị viên cấp quyền';

  @override
  String get assistantLiveBlockedPausedShort => 'Tạm thời không khả dụng';

  @override
  String get assistantLiveBlockedPlanTitle => 'Live có trong các gói trả phí';

  @override
  String get assistantLiveBlockedCreditsTitle => 'Nạp thêm để dùng Live';

  @override
  String get assistantLiveBlockedLimitTitle => 'Bạn đã đạt giới hạn Live';

  @override
  String get assistantLiveBlockedRoleTitle => 'Bạn chưa có quyền dùng Live ở đây';

  @override
  String get assistantLiveBlockedPausedTitle => 'Live tạm thời không khả dụng';

  @override
  String assistantLiveBlockedPlanBody(String plans) {
    return 'Nâng cấp lên $plans để trò chuyện bằng giọng nói với Mira.';
  }

  @override
  String assistantLiveBlockedCreditsBody(String balance, String minimum) {
    return 'Bạn còn $balance tín dụng. Live cần ít nhất $minimum.';
  }

  @override
  String assistantLiveBlockedLimitBodyToday(String time) {
    return 'Bạn có thể dùng lại lúc $time.';
  }

  @override
  String assistantLiveBlockedLimitBodyOn(String date, String time) {
    return 'Bạn có thể dùng lại vào $date lúc $time.';
  }

  @override
  String get assistantLiveBlockedLimitBodyLater => 'Hãy thử lại sau ít phút.';

  @override
  String get assistantLiveBlockedRoleBody => 'Chủ sở hữu hoặc quản trị viên của không gian làm việc có thể cấp quyền cho bạn.';

  @override
  String get assistantLiveBlockedPausedBody => 'Chúng tôi đang khắc phục. Bạn vẫn có thể nhắn tin với Mira.';

  @override
  String assistantLiveBlockedBilledTo(String workspace) {
    return 'Tính phí cho: $workspace';
  }

  @override
  String get assistantLiveBlockedPersonalWorkspace => 'Không gian cá nhân';

  @override
  String get assistantLiveBlockedOpenBilling => 'Mở trang thanh toán';

  @override
  String get assistantLiveBlockedManageOnWeb => 'Quản lý gói của bạn trên web tại tuturuuu.com.';

  @override
  String get assistantLiveBlockedIosPlanTitle => 'Quyền truy cập hiện tại không bao gồm Live';

  @override
  String get assistantLiveBlockedIosPlanBody => 'Bạn vẫn có thể nhắn tin với Mira.';

  @override
  String get assistantLiveBlockedIosCreditsTitle => 'Không đủ tín dụng để dùng Live';

  @override
  String get assistantLiveBlockedIosPlanShort => 'Không khả dụng với quyền truy cập hiện tại';

  @override
  String get financeInterestAnnualRatePlaceholder => 'Ví dụ: 4,5';

  @override
  String get assistantLiveBlockedGotIt => 'Đã hiểu';

  @override
  String get assistantLiveBlockedNotNow => 'Để sau';

  @override
  String get assistantLiveBlockedSeeWhy => 'Xem lý do';

  @override
  String assistantLiveBlockedLockedLabel(String reason) {
    return 'Live đang bị khóa. $reason';
  }

  @override
  String get financeInvoiceItems => 'Sản phẩm';

  @override
  String get financeInvoiceSubtotal => 'Tạm tính';

  @override
  String get financeInvoiceAdjustment => 'Giảm giá';

  @override
  String get financeInvoiceTotal => 'Tổng cộng';

  @override
  String get financeInvoiceShare => 'Chia sẻ hóa đơn';

  @override
  String financeInvoiceLineDetail(String quantity, String unit, String price) {
    return '$quantity $unit × $price';
  }

  @override
  String get financeInvoiceLinesUnavailable => 'Không tải được danh sách sản phẩm';

  @override
  String get financeInvoiceSurcharge => 'Điều chỉnh';

  @override
  String get financeWalletRoleAccess => 'Quyền vai trò';

  @override
  String get financeWalletRoleGrant => 'Cấp quyền vai trò';

  @override
  String get financeWalletRoleEmpty => 'Chưa có vai trò nào được truy cập';

  @override
  String get financeWalletRoleEmptyBody => 'Thành viên xem ví này qua các vai trò được cấp tại đây.';

  @override
  String get financeWalletRoleAllGranted => 'Mọi vai trò đều đã có quyền';

  @override
  String get financeWalletRoleWindow => 'Khoảng lịch sử';

  @override
  String get financeWalletRoleWindow1Day => '1 ngày gần nhất';

  @override
  String get financeWalletRoleWindow3Days => '3 ngày gần nhất';

  @override
  String get financeWalletRoleWindow7Days => '7 ngày gần nhất';

  @override
  String get financeWalletRoleWindow2Weeks => '2 tuần gần nhất';

  @override
  String get financeWalletRoleWindow1Month => '1 tháng gần nhất';

  @override
  String get financeWalletRoleWindow1Quarter => '1 quý gần nhất';

  @override
  String get financeWalletRoleWindow1Year => '1 năm gần nhất';

  @override
  String get financeWalletRoleWindowCustom => 'Tùy chỉnh';

  @override
  String financeWalletRoleWindowDays(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count ngày gần nhất',
    );
    return '$_temp0';
  }

  @override
  String get financeWalletRoleCustomDays => 'Số ngày lịch sử';

  @override
  String get financeWalletRoleCustomDaysInvalid => 'Nhập từ 1 đến 365 ngày';

  @override
  String get financeWalletRoleRevoke => 'Thu hồi quyền';

  @override
  String financeWalletRoleRevokeTitle(String role) {
    return 'Thu hồi $role?';
  }

  @override
  String get financeWalletRoleRevokeBody => 'Thành viên chỉ có vai trò này sẽ không còn thấy ví.';

  @override
  String get financeWalletRoleSaved => 'Đã lưu quyền vai trò';

  @override
  String get financeWalletRoleRevoked => 'Đã thu hồi quyền vai trò';

  @override
  String get financeInterestPendingDeposits => 'Chờ tính lãi';

  @override
  String financeInterestDepositedOn(String date) {
    return 'Nạp $date';
  }

  @override
  String financeInterestStartsIn(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: 'Tính lãi sau $count ngày',
      one: 'Tính lãi từ ngày mai',
      zero: 'Tính lãi từ hôm nay',
    );
    return '$_temp0';
  }

  @override
  String get financeInterestProjectionChart => 'Lãi dự kiến';

  @override
  String get mastermindFleetNowEyebrow => 'Đang diễn ra';

  @override
  String mastermindFleetDigestLanes(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count luồng đang chạy.',
      zero: 'Không có luồng nào đang chạy.',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetDigestFailed(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count luồng thất bại.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetDigestFrozen => 'Main đang đóng băng.';

  @override
  String mastermindFleetDigestFrozenReason(String reason) {
    return 'Main đang đóng băng: $reason.';
  }

  @override
  String mastermindFleetDigestQueued(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count commit đang chờ phía sau.',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetDigestLogins(int count, String list) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count lần đăng nhập đang chặn công việc: $list.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetDigestProductionDown => 'Production đang ngừng hoạt động.';

  @override
  String get mastermindFleetDigestProductionDegraded => 'Production đang suy giảm.';

  @override
  String mastermindFleetDigestIncidents(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count sự cố đang mở.',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetLoginOn(String service, String machine) {
    return '$service trên $machine';
  }

  @override
  String get mastermindFleetKpiRunning => 'Luồng đang chạy';

  @override
  String get mastermindFleetKpiNeedsYou => 'Cần bạn';

  @override
  String get mastermindFleetKpiLogins => 'Chờ đăng nhập';

  @override
  String get mastermindFleetReleaseMain => 'Main';

  @override
  String get mastermindFleetReleaseProduction => 'Production';

  @override
  String get mastermindFleetReleaseMigrations => 'Migration';

  @override
  String get mastermindFleetReleaseIncidents => 'Sự cố';

  @override
  String get mastermindFleetAlertsTitle => 'Cảnh báo tiêu hao SLO';

  @override
  String get mastermindFleetAlertPage => 'Khẩn';

  @override
  String get mastermindFleetAlertTicket => 'Theo dõi';

  @override
  String get mastermindFleetAlertAvailability => 'Khả dụng';

  @override
  String get mastermindFleetAlertLatency => 'Độ trễ';

  @override
  String mastermindFleetAlertBurn(String indicator, String long, String short) {
    return '$indicator · tiêu hao $long× dài, $short× ngắn';
  }

  @override
  String mastermindFleetHeadlinePaging(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count SLO đang báo khẩn',
    );
    return '$_temp0';
  }

  @override
  String mastermindFleetDigestAlerts(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count cảnh báo SLO đang kích hoạt.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetMainOpen => 'Đang mở';

  @override
  String get mastermindFleetMainFrozen => 'Đóng băng';

  @override
  String mastermindFleetQueued(int count) {
    return '$count đang chờ';
  }

  @override
  String get mastermindFleetProductionHealthy => 'Ổn định';

  @override
  String get mastermindFleetProductionDegraded => 'Suy giảm';

  @override
  String get mastermindFleetProductionDown => 'Ngừng hoạt động';

  @override
  String get mastermindFleetProductionUnknown => 'Không rõ';

  @override
  String mastermindFleetMigrationsPending(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count đang chờ',
      zero: 'Không có',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetMigrationIdle => 'Rảnh';

  @override
  String get mastermindFleetMigrationStaging => 'Trên staging';

  @override
  String get mastermindFleetMigrationGated => 'Production đang chờ cổng';

  @override
  String get mastermindFleetMigrationApplying => 'Đang áp dụng';

  @override
  String get mastermindFleetMigrationFailed => 'Thất bại';

  @override
  String mastermindFleetIncidentsOpen(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count đang mở',
      zero: 'Không có',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetTierUrgent => 'Khẩn cấp';

  @override
  String get mastermindFleetTierAccess => 'Yêu cầu đăng nhập';

  @override
  String get mastermindFleetTierDecide => 'Cần quyết định';

  @override
  String get mastermindFleetTierFyi => 'Để bạn biết';

  @override
  String mastermindFleetDueIn(String time) {
    return 'Còn $time';
  }

  @override
  String get mastermindFleetPastDeadline => 'Đã quá hạn';

  @override
  String mastermindFleetCountdownHours(int hours, int minutes) {
    return '$hours giờ $minutes phút';
  }

  @override
  String get mastermindFleetWhy => 'Lý do';

  @override
  String get mastermindFleetIfNoAnswer => 'Nếu không trả lời';

  @override
  String get mastermindFleetFrom => 'Từ';

  @override
  String get mastermindFleetMore => 'Thêm';

  @override
  String get mastermindFleetFewer => 'Thu gọn';

  @override
  String get mastermindFleetSnooze => 'Tạm hoãn';

  @override
  String get mastermindFleetSnooze15 => '15 phút';

  @override
  String get mastermindFleetSnooze60 => '1 giờ';

  @override
  String get mastermindFleetSnoozeMorning => '08:00 ngày mai';

  @override
  String get mastermindFleetSnoozeDeadline => 'Đến 5 phút trước hạn';

  @override
  String get mastermindFleetSnoozedTitle => 'Tạm hoãn';

  @override
  String mastermindFleetSnoozedUntil(String time) {
    return 'Quay lại lúc $time';
  }

  @override
  String mastermindFleetSnoozedToast(String time) {
    return 'Tạm hoãn đến $time';
  }

  @override
  String get mastermindFleetUnsnooze => 'Hiện ngay';

  @override
  String get mastermindFleetUndo => 'Hoàn tác';

  @override
  String get mastermindFleetAnswerQueued => 'Sắp gửi';

  @override
  String get mastermindFleetAnswerClosed => 'Yêu cầu này đã đóng';

  @override
  String get mastermindFleetAnswerSignedIn => 'Đã đăng nhập';

  @override
  String get mastermindFleetAnsweredOnMastermind => 'Đã trả lời trên Mastermind';

  @override
  String get mastermindFleetAnsweredOnMobile => 'Đã trả lời trên di động';

  @override
  String get mastermindFleetAnsweredOnWhatsapp => 'Đã trả lời trên WhatsApp';

  @override
  String get mastermindFleetAnsweredOnCli => 'Đã trả lời qua CLI';

  @override
  String get mastermindFleetResolvedClosed => 'Đã đóng';

  @override
  String get mastermindFleetLoginWaiting => 'Đang chờ bạn';

  @override
  String get mastermindFleetLoginApproved => 'Đang kiểm tra đăng nhập';

  @override
  String get mastermindFleetLoginVerified => 'Agent đã xác minh';

  @override
  String get mastermindFleetLoginExpired => 'Hết hạn';

  @override
  String get mastermindFleetLoginFailed => 'Không thấy đăng nhập';

  @override
  String mastermindFleetExpiresIn(String time) {
    return 'Hết hạn sau $time';
  }

  @override
  String get mastermindFleetCopyCode => 'Sao chép mã';

  @override
  String get mastermindFleetCodeCopied => 'Đã sao chép mã';

  @override
  String mastermindFleetDeviceCode(String code) {
    return 'Mã thiết bị $code';
  }

  @override
  String mastermindFleetOpenHost(String host) {
    return 'Mở $host';
  }

  @override
  String mastermindFleetFinishOn(String machine) {
    return 'Hoàn tất trên $machine';
  }

  @override
  String get mastermindFleetSignedIn => 'Tôi đã đăng nhập';

  @override
  String get mastermindFleetSnoozeFailed => 'Không thể tạm hoãn trên thiết bị này';

  @override
  String get mastermindFleetAccessTitle => 'Quyền truy cập đội máy';

  @override
  String get mastermindFleetAccessViewStatus => 'Trạng thái';

  @override
  String get mastermindFleetAccessViewRequests => 'Yêu cầu';

  @override
  String get mastermindFleetAccessViewLink => 'Liên kết chat';

  @override
  String get mastermindFleetAccessViewApprovals => 'Phê duyệt';

  @override
  String get mastermindFleetAccessKpiLanes => 'Luồng việc';

  @override
  String get mastermindFleetAccessKpiRunning => 'Đang chạy';

  @override
  String get mastermindFleetAccessKpiBlocked => 'Bị chặn';

  @override
  String get mastermindFleetAccessKpiReady => 'Sẵn sàng';

  @override
  String mastermindFleetAccessGenerated(String time) {
    return 'Tạo lúc $time';
  }

  @override
  String mastermindFleetAccessReceived(String time) {
    return 'Nhận lúc $time';
  }

  @override
  String get mastermindFleetAccessStale => 'Đã cũ';

  @override
  String mastermindFleetAccessEta(String time) {
    return 'Dự kiến $time';
  }

  @override
  String get mastermindFleetAccessNoDigest => 'Chưa có cập nhật cho dự án của bạn';

  @override
  String get mastermindFleetAccessNoLanes => 'Không có luồng việc';

  @override
  String get mastermindFleetAccessLanePlanned => 'Đã lên kế hoạch';

  @override
  String get mastermindFleetAccessLaneRunning => 'Đang chạy';

  @override
  String get mastermindFleetAccessLaneBlocked => 'Bị chặn';

  @override
  String get mastermindFleetAccessLaneReady => 'Sẵn sàng';

  @override
  String get mastermindFleetAccessLaneDone => 'Hoàn tất';

  @override
  String get mastermindFleetAccessLanePaused => 'Tạm dừng';

  @override
  String get mastermindFleetAccessBlockerDependency => 'Phụ thuộc';

  @override
  String get mastermindFleetAccessBlockerReview => 'Chờ duyệt mã';

  @override
  String get mastermindFleetAccessBlockerCi => 'CI';

  @override
  String get mastermindFleetAccessBlockerApproval => 'Phê duyệt';

  @override
  String get mastermindFleetAccessBlockerReleaseHold => 'Tạm giữ phát hành';

  @override
  String get mastermindFleetAccessBlockerCapacity => 'Công suất';

  @override
  String get mastermindFleetAccessBlockerIncident => 'Sự cố';

  @override
  String get mastermindFleetAccessNewRequest => 'Yêu cầu mới';

  @override
  String get mastermindFleetAccessNoRequests => 'Chưa có yêu cầu';

  @override
  String get mastermindFleetAccessShowOlder => 'Xem cũ hơn';

  @override
  String get mastermindFleetAccessKindStatusQuestion => 'Hỏi trạng thái';

  @override
  String get mastermindFleetAccessKindComment => 'Bình luận';

  @override
  String get mastermindFleetAccessKindPrioritySet => 'Đặt mức ưu tiên';

  @override
  String get mastermindFleetAccessKindApproveItem => 'Duyệt mục sẵn sàng';

  @override
  String get mastermindFleetAccessKindWorkCreate => 'Tạo việc';

  @override
  String get mastermindFleetAccessKindWorkRedirect => 'Chuyển hướng việc';

  @override
  String get mastermindFleetAccessKindLanePause => 'Tạm dừng luồng việc';

  @override
  String get mastermindFleetAccessKindApproveDeploy => 'Duyệt triển khai';

  @override
  String get mastermindFleetAccessKindApproveProductionChange => 'Duyệt thay đổi production';

  @override
  String get mastermindFleetAccessStatePendingApproval => 'Chờ phê duyệt';

  @override
  String get mastermindFleetAccessStateApproved => 'Đã duyệt';

  @override
  String get mastermindFleetAccessStateRejected => 'Bị từ chối';

  @override
  String get mastermindFleetAccessStateClaimed => 'Đã nhận';

  @override
  String get mastermindFleetAccessStateDispatched => 'Đã giao';

  @override
  String get mastermindFleetAccessStateDone => 'Hoàn tất';

  @override
  String get mastermindFleetAccessStateFailed => 'Thất bại';

  @override
  String get mastermindFleetAccessStateExpired => 'Hết hạn';

  @override
  String get mastermindFleetAccessStateCancelled => 'Đã hủy';

  @override
  String get mastermindFleetAccessSubmit => 'Gửi yêu cầu';

  @override
  String get mastermindFleetAccessSubmitted => 'Đã gửi yêu cầu';

  @override
  String get mastermindFleetAccessChoose => 'Chọn';

  @override
  String get mastermindFleetAccessFieldKind => 'Loại yêu cầu';

  @override
  String get mastermindFleetAccessFieldProject => 'Dự án';

  @override
  String get mastermindFleetAccessFieldTopic => 'Chủ đề';

  @override
  String get mastermindFleetAccessFieldTarget => 'Đối tượng';

  @override
  String get mastermindFleetAccessFieldTargetPlaceholder => 'Khóa danh mục';

  @override
  String get mastermindFleetAccessFieldPriority => 'Mức ưu tiên';

  @override
  String get mastermindFleetAccessFieldTemplate => 'Mẫu';

  @override
  String get mastermindFleetAccessFieldObjective => 'Mục tiêu';

  @override
  String get mastermindFleetAccessFieldEnvironment => 'Môi trường';

  @override
  String get mastermindFleetAccessFieldCommit => 'Commit SHA';

  @override
  String get mastermindFleetAccessFieldCommitPlaceholder => 'SHA 40 ký tự';

  @override
  String get mastermindFleetAccessFieldQuote => 'Ghi chú';

  @override
  String get mastermindFleetAccessFieldQuotePlaceholder => 'Thêm ghi chú';

  @override
  String get mastermindFleetAccessTopicStatus => 'Trạng thái';

  @override
  String get mastermindFleetAccessTopicReadiness => 'Mức sẵn sàng';

  @override
  String get mastermindFleetAccessTopicTimeline => 'Tiến độ';

  @override
  String get mastermindFleetAccessPriorityLow => 'Thấp';

  @override
  String get mastermindFleetAccessPriorityNormal => 'Bình thường';

  @override
  String get mastermindFleetAccessPriorityHigh => 'Cao';

  @override
  String get mastermindFleetAccessPriorityUrgent => 'Khẩn cấp';

  @override
  String get mastermindFleetAccessTemplateInvestigation => 'Điều tra';

  @override
  String get mastermindFleetAccessTemplateMaintenance => 'Bảo trì';

  @override
  String get mastermindFleetAccessTemplateRegressionFix => 'Sửa lỗi hồi quy';

  @override
  String get mastermindFleetAccessObjectiveInvestigate => 'Điều tra';

  @override
  String get mastermindFleetAccessObjectiveVerify => 'Xác minh';

  @override
  String get mastermindFleetAccessObjectivePrepareReview => 'Chuẩn bị đánh giá';

  @override
  String get mastermindFleetAccessEnvironmentStaging => 'Staging';

  @override
  String get mastermindFleetAccessEnvironmentProduction => 'Production';

  @override
  String get mastermindFleetAccessErrorRequired => 'Bắt buộc';

  @override
  String get mastermindFleetAccessErrorTarget => 'Dùng chữ thường, chữ số, - hoặc _';

  @override
  String get mastermindFleetAccessErrorCommit => 'Nhập đủ SHA 40 ký tự';

  @override
  String get mastermindFleetAccessErrorQuoteTooLong => 'Tối đa 1.000 ký tự';

  @override
  String get mastermindFleetAccessFailureSession => 'Đội máy không thể xác minh phiên của bạn';

  @override
  String get mastermindFleetAccessFailureForbidden => 'Tài khoản này không còn quyền truy cập đội máy';

  @override
  String get mastermindFleetAccessFailureQuota => 'Đã đạt giới hạn yêu cầu. Hãy thử lại sau';

  @override
  String get mastermindFleetAccessFailureStale => 'Danh mục dự án đã thay đổi. Hãy kiểm tra đối tượng rồi thử lại';

  @override
  String get mastermindFleetAccessFailureInvalid => 'Đội máy không chấp nhận yêu cầu này';

  @override
  String get mastermindFleetAccessFailureUnavailable => 'Không thể kết nối đội máy';

  @override
  String get mastermindFleetAccessFailureUnreadable => 'Không đọc được phản hồi của đội máy';

  @override
  String get mastermindFleetAccessFailureInvalidConfirmation => 'ID liên kết hoặc mã xác nhận sai hoặc đã hết hạn';

  @override
  String get mastermindFleetAccessFailureAlreadyLinked => 'Tài khoản chat này đã được liên kết';

  @override
  String get mastermindFleetAccessLinkStart => 'Lấy mã liên kết';

  @override
  String get mastermindFleetAccessLinkSendCode => 'Gửi mã này cho Mira trong cuộc trò chuyện riêng';

  @override
  String mastermindFleetAccessLinkExpiresIn(String time) {
    return 'Hết hạn sau $time';
  }

  @override
  String get mastermindFleetAccessLinkExpired => 'Mã đã hết hạn';

  @override
  String get mastermindFleetAccessLinkNewCode => 'Mã mới';

  @override
  String get mastermindFleetAccessLinkCopy => 'Sao chép';

  @override
  String get mastermindFleetAccessLinkCopied => 'Đã sao chép mã';

  @override
  String mastermindFleetAccessLinkCodeLabel(String code) {
    return 'Mã liên kết $code';
  }

  @override
  String get mastermindFleetAccessLinkIdField => 'ID liên kết';

  @override
  String get mastermindFleetAccessLinkConfirmationField => 'Mã xác nhận';

  @override
  String get mastermindFleetAccessLinkFromReply => 'Trong tin trả lời của Mira';

  @override
  String get mastermindFleetAccessLinkIdInvalid => 'Dán ID đúng như Mira đã gửi';

  @override
  String get mastermindFleetAccessLinkConfirmationInvalid => 'Dán đúng mã 43 ký tự';

  @override
  String get mastermindFleetAccessLinkCheck => 'Kiểm tra liên kết';

  @override
  String get mastermindFleetAccessLinkChannel => 'Kênh';

  @override
  String get mastermindFleetAccessLinkAccount => 'Tài khoản';

  @override
  String get mastermindFleetAccessLinkConfirm => 'Xác nhận liên kết';

  @override
  String get mastermindFleetAccessLinkStartOver => 'Làm lại';

  @override
  String mastermindFleetAccessLinkLinked(String account, String channel) {
    return 'Đã liên kết với $account trên $channel';
  }

  @override
  String get mastermindFleetAccessApprovalsUnavailable => 'Ứng dụng chưa hỗ trợ phê duyệt';

  @override
  String get mastermindFleetAccessNeedsOwnerApproval => 'Cần chủ sở hữu duyệt';

  @override
  String get mastermindFleetAccessSentForOwnerApproval => 'Đã gửi để chủ sở hữu duyệt.';

  @override
  String get mastermindFleetAccessDiscardTitle => 'Bỏ yêu cầu này?';

  @override
  String get mastermindFleetAccessDiscard => 'Bỏ';

  @override
  String get mastermindFleetAccessKeepEditing => 'Tiếp tục sửa';

  @override
  String get mastermindFleetAccessAppDescription => 'Trạng thái đội máy, yêu cầu và liên kết chat';

  @override
  String mastermindFleetAgeSeconds(int count) {
    return '$count giây trước';
  }

  @override
  String mastermindFleetAnswerRetrying(int seconds) {
    return 'Chưa gửi được · thử lại sau $seconds giây';
  }

  @override
  String get mastermindFleetAnswerRetryNow => 'Thử lại ngay';

  @override
  String get mastermindFleetAnswerClosedBeforeSent => 'Yêu cầu này đã đóng trước khi câu trả lời của bạn tới';

  @override
  String mastermindFleetAnswerRejected(String reason) {
    return 'Chưa gửi được · $reason';
  }

  @override
  String get mastermindFleetRejectUnknownOption => 'Lựa chọn này không còn nữa';

  @override
  String get mastermindFleetRejectInvalid => 'Hệ thống từ chối câu trả lời này';

  @override
  String get mastermindFleetRejectForbidden => 'Quyền truy cập của bạn đã thay đổi';

  @override
  String get mastermindFleetDismiss => 'Bỏ qua';

  @override
  String get mastermindFleetUndeliveredTitle => 'Chưa gửi được';

  @override
  String mastermindFleetSendToIris(String name) {
    return 'Gửi cho $name dưới dạng ghi chú';
  }

  @override
  String mastermindFleetIrisSendFailed(String name) {
    return 'Không liên lạc được với $name';
  }

  @override
  String mastermindFleetIrisNote(String title, String text) {
    return 'Về \"$title\": $text';
  }

  @override
  String mastermindFleetAnswerChallenged(int seconds) {
    return 'Chưa gửi được: máy chủ yêu cầu xác minh trình duyệt · thử lại sau $seconds giây';
  }

  @override
  String get mastermindFleetRejectChallenge => 'máy chủ yêu cầu xác minh trình duyệt. Hãy trả lời qua WhatsApp';

  @override
  String get mastermindUsageAllMachines => 'Tất cả máy';

  @override
  String get mastermindUsageAllProviders => 'Tất cả nhà cung cấp';

  @override
  String get mastermindUsageAvailable => 'Khả dụng';

  @override
  String get mastermindUsageAwaitingRefresh => 'Đang chờ cập nhật hạn mức';

  @override
  String get mastermindUsageCacheRead => 'Đọc bộ nhớ đệm';

  @override
  String get mastermindUsageCacheWrite => 'Ghi bộ nhớ đệm';

  @override
  String get mastermindUsageCostByAccount => 'Chi phí theo tài khoản (USD)';

  @override
  String get mastermindUsageCostByDay => 'Chi phí theo ngày (USD, ICT)';

  @override
  String get mastermindUsageCostByModel => 'Chi phí theo mô hình (USD)';

  @override
  String get mastermindUsageDay => 'Ngày';

  @override
  String get mastermindUsageDisabled => 'Nhà cung cấp đã tắt hoặc chưa khả dụng trên máy này.';

  @override
  String get mastermindUsageEmailMissing => 'Chưa có email tài khoản';

  @override
  String get mastermindUsageInput => 'Đầu vào chưa lưu đệm';

  @override
  String mastermindUsageLastReceived(String age) {
    return 'Nhận lần cuối $age';
  }

  @override
  String get mastermindUsageLimited => 'Hết hạn mức';

  @override
  String get mastermindUsageMachine => 'Máy';

  @override
  String get mastermindUsageMissing => 'Chưa có dữ liệu';

  @override
  String get mastermindUsageModel => 'Mô hình';

  @override
  String get mastermindUsageNoConfirmedQuota => 'Chưa xác nhận được hạn mức hiện tại';

  @override
  String get mastermindUsageOutput => 'Đầu ra';

  @override
  String get mastermindUsagePartial => 'Thiếu một phần dữ liệu sử dụng hoặc giá. Tổng chi phí gồm các bản ghi đã có giá.';

  @override
  String get mastermindUsageProvider => 'Nhà cung cấp';

  @override
  String get mastermindUsageReadiness => 'Có thể chạy ngay';

  @override
  String get mastermindUsageSession => 'Đã dùng trong phiên';

  @override
  String get mastermindUsageSessionLimited => 'Đã hết hạn mức phiên.';

  @override
  String get mastermindUsageSignInRequired => 'Cần đăng nhập.';

  @override
  String get mastermindUsageSpendLimited => 'Đã chạm giới hạn chi tiêu.';

  @override
  String get mastermindUsageStale => 'Dữ liệu cũ';

  @override
  String get mastermindUsageTokens => 'Mức sử dụng token';

  @override
  String get mastermindUsageUnattributed => 'Chưa rõ tài khoản';

  @override
  String get mastermindUsageUnsupported => 'Nhà cung cấp này không báo hạn mức tại đây.';

  @override
  String get mastermindUsageWeekly => 'Đã dùng trong tuần';

  @override
  String get mastermindUsageWeeklyLimited => 'Đã hết hạn mức tuần.';

  @override
  String get mastermindUsageNext => 'Tiếp';

  @override
  String get mastermindUsagePrevious => 'Trước';

  @override
  String get mastermindUsageMonthly => 'Đã dùng trong tháng';

  @override
  String get mastermindUsageMonthlyLimited => 'Đã chạm giới hạn tháng.';

  @override
  String get mastermindUsageNotReported => 'Đã đăng nhập, nhưng nhà cung cấp chưa báo khung hạn mức nào.';

  @override
  String get mastermindUsageProviderUnavailable => 'Nhà cung cấp báo hạn mức hiện không khả dụng.';

  @override
  String get mastermindUsageNoAccountAvailable => 'Hiện không tài khoản nào chạy được. Mỗi tài khoản đều bị giới hạn, đã đăng xuất hoặc bị tắt.';

  @override
  String get mastermindUsageReaderNotConfigured => 'Máy này chưa được thiết lập trình đọc mức dùng, nên hạn mức của máy không được đọc.';

  @override
  String get mastermindUsageReaderMissing => 'Bộ phát hành thiếu thông tin xác thực của trình đọc mức dùng cho máy này.';

  @override
  String get mastermindUsageReaderRefused => 'Máy này đã từ chối thông tin xác thực của trình đọc mức dùng. Hãy cấp mã đọc mới.';

  @override
  String get mastermindUsageEnvironmentMismatch => 'Máy trả lời với một môi trường T3 khác, nên mức dùng không được đọc.';

  @override
  String get mastermindUsageConfigInvalid => 'Thiết lập trình đọc mức dùng của máy này không hợp lệ.';

  @override
  String get mastermindUsageUnreachable => 'Máy không phản hồi yêu cầu đọc mức dùng.';

  @override
  String get mastermindUsageQuotaNotReported => 'Máy đã phản hồi nhưng không kèm số liệu hạn mức.';

  @override
  String get mastermindUsageReadFailed => 'Không đọc được mức dùng trên máy này.';

  @override
  String mastermindUsagePartialUnread(String machines) {
    return 'Không có bản ghi mức dùng từ $machines.';
  }

  @override
  String mastermindUsagePartialSources(String machines) {
    return 'Một số nguồn mức dùng trên $machines chưa đầy đủ.';
  }

  @override
  String mastermindUsagePartialStale(String machines) {
    return 'Bản ghi mức dùng từ $machines đã cũ hơn 2 phút.';
  }

  @override
  String get mastermindUsageUnpricedUncounted => 'Một phần mức dùng chưa có giá, nên tổng chi phí không tính phần này.';

  @override
  String get mastermindFleetOutcomesUnread => 'Chưa đọc được các luồng. Không hiển thị kết quả.';

  @override
  String mastermindUsageUnpricedRecords(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count bản ghi mức dùng chưa có giá, nên tổng chi phí không tính các bản ghi này.',
    );
    return '$_temp0';
  }

  @override
  String get mastermindFleetStopped => 'Luồng đã dừng';

  @override
  String get mastermindFleetOutcomesTitle => 'Kết quả hôm nay theo máy';

  @override
  String get mastermindFleetOutcomesPartial => 'Dữ liệu một phần';

  @override
  String mastermindFleetOutcomesLanes(int failed, int retried) {
    return '$failed lỗi · $retried đã thử lại hôm nay. Đếm theo luồng: máy liên kết này không chia sẻ loại lỗi.';
  }

  @override
  String get mastermindFleetOutcomesOffline => 'Ngoại tuyến. Chưa thu thập kết quả.';

  @override
  String mastermindFleetOutcomesSummary(int real, int quotaRecovered, int quotaUnrecovered, int unclassified) {
    return '$real lần lỗi · $quotaRecovered lần hết hạn mức đã tự phục hồi · $quotaUnrecovered lần hết hạn mức chưa tự phục hồi · $unclassified chưa phân loại';
  }

  @override
  String get mastermindTabProjects => 'Dự án';

  @override
  String get mastermindProjectsThisMachine => 'Máy này';

  @override
  String get mastermindTranscriptIdle => 'Không hoạt động';

  @override
  String get mastermindTranscriptPending => 'Đang chờ xử lý';

  @override
  String get mastermindTranscriptRunning => 'Đang chạy';

  @override
  String get mastermindTranscriptWaiting => 'Đang chờ';

  @override
  String get mastermindTranscriptCompleted => 'Đã hoàn tất';

  @override
  String get mastermindTranscriptFailed => 'Thất bại';

  @override
  String get mastermindTranscriptCancelled => 'Đã hủy';

  @override
  String get mastermindTranscriptInterrupted => 'Đã gián đoạn';

  @override
  String get mastermindTranscriptInterAgent => 'Tin nhắn giữa các tác tử';

  @override
  String get mastermindTranscriptDelegated => 'Tác vụ được giao';

  @override
  String get mastermindTranscriptOperation => 'Sự kiện vận hành';

  @override
  String get mastermindTranscriptAttachmentsUnavailable => 'Máy này hiện không thể nhận tệp đính kèm.';

  @override
  String get mastermindTranscriptAttachmentLimit => 'Chọn tối đa 6 tệp, 10 MB mỗi tệp và tổng cộng 25 MB.';

  @override
  String get mastermindTranscriptAttachmentUnsupported => 'Chọn tệp PNG, JPEG, WebP, GIF hoặc văn bản UTF-8.';

  @override
  String get mastermindTranscriptAttachmentUnreadable => 'Không đọc được tệp đã chọn.';

  @override
  String get mastermindTranscriptRemoveAttachment => 'Gỡ tệp đính kèm';

  @override
  String get mastermindProjectsSearch => 'Tìm luồng';

  @override
  String get mastermindProjectsUnassigned => 'Chưa gán dự án';

  @override
  String mastermindProjectsLoadMore(int count) {
    return 'Tải thêm $count';
  }

  @override
  String get mastermindProjectsLoadingThreads => 'Đang tải luồng';

  @override
  String get mastermindProjectsNew => 'mới';

  @override
  String mastermindProjectsUnread(int count) {
    return '$count chưa đọc';
  }

  @override
  String get mastermindProjectsEmpty => 'Không có luồng phù hợp';

  @override
  String mastermindProjectsStaleList(String time) {
    return 'Đang hiện danh sách lúc $time';
  }

  @override
  String mastermindProjectsMachineUnreachable(String machine) {
    return '$machine, không kết nối được';
  }

  @override
  String get mastermindProjectsErrorOffline => 'Máy đang ngoại tuyến';

  @override
  String get mastermindProjectsErrorTimeout => 'Máy không phản hồi kịp';

  @override
  String get mastermindProjectsErrorNotFound => 'Luồng này không còn trên máy';

  @override
  String get mastermindProjectsErrorMfa => 'Xác thực MFA trên thiết bị này để trả lời';

  @override
  String get mastermindProjectsErrorRateLimited => 'Quá nhiều yêu cầu. Hãy thử lại sau';

  @override
  String get mastermindProjectsErrorUnsupported => 'Máy này liệt kê luồng không theo dự án';

  @override
  String get mastermindProjectsErrorUnavailable => 'Hiện không đọc được luồng';

  @override
  String get mastermindProjectsStateRunning => 'Agent đang làm';

  @override
  String get mastermindProjectsStateWaiting => 'Đang chờ bạn';

  @override
  String get mastermindProjectsStateIdle => 'Đã xong';

  @override
  String get mastermindProjectsStateFailed => 'Lỗi';

  @override
  String get mastermindProjectsLoadEarlier => 'Tải tin cũ hơn';

  @override
  String get mastermindProjectsTruncated => 'Đã cắt bớt';

  @override
  String get mastermindProjectsReplyHint => 'Trả lời, có điều hướng';

  @override
  String get mastermindProjectsSend => 'Gửi';

  @override
  String get mastermindProjectsReplyTooLong => 'Tối đa 4.000 ký tự';

  @override
  String get mastermindProjectsReceiptSending => 'Đang gửi';

  @override
  String get mastermindProjectsReceiptSent => 'Đã gửi';

  @override
  String get mastermindProjectsReceiptSteered => 'Đã điều hướng vào lượt đang chạy';

  @override
  String get mastermindProjectsReceiptStarted => 'Đã bắt đầu';

  @override
  String get mastermindProjectsReceiptQueued => 'Đã xếp hàng';

  @override
  String get mastermindProjectsReceiptDelivered => 'Đã chuyển';

  @override
  String get mastermindProjectsReceiptNotDelivered => 'Chưa gửi được';

  @override
  String get mastermindProjectsErrorInvalid => 'Không dùng được nội dung tìm này. Hãy thử ít từ hơn';

  @override
  String mastermindProjectsReadingMachine(String machine) {
    return 'Đang đọc $machine. Việc này mất vài giây.';
  }

  @override
  String mastermindFleetAnswerRetryingAttempt(int attempt, int seconds) {
    return 'Chưa gửi được · lần $attempt · thử lại sau $seconds giây';
  }

  @override
  String get mastermindFleetAnswerChangesRequested => 'Đã yêu cầu chỉnh sửa';

  @override
  String get mastermindFleetUrgencyHigh => 'Cao';

  @override
  String get mastermindFleetUrgencyNormal => 'Thường';

  @override
  String mastermindFleetInboxNeedsYouTab(int count) {
    return 'Cần bạn $count';
  }

  @override
  String mastermindFleetInboxFyiTab(int count) {
    return 'FYI $count';
  }

  @override
  String get mastermindFleetUpdatesTitle => 'Cập nhật';

  @override
  String get mastermindFleetMoreOptions => 'Thêm lựa chọn';

  @override
  String get mastermindFleetInlineReplyPlaceholder => 'Trả lời…';

  @override
  String get mastermindFleetSendAndNext => 'Gửi và tiếp';

  @override
  String get mastermindFleetResolvedClosedHere => 'cũng đã đóng ở đây';

  @override
  String get mastermindFleetReviewBadge => 'Duyệt thiết kế';

  @override
  String get mastermindFleetReviewOpenMockup => 'Mở bản thiết kế đầy đủ';

  @override
  String get mastermindFleetReviewRequestChanges => 'Yêu cầu chỉnh sửa';

  @override
  String get mastermindFleetReviewChangesPlaceholder => 'Cần thay đổi gì?';

  @override
  String get mastermindFleetReviewPreview => 'Bản xem trước. Mở bản thiết kế đầy đủ.';

  @override
  String get mastermindFleetReviewPreviewUnavailable => 'Không tải được bản xem trước';

  @override
  String mastermindFleetLive(String age) {
    return 'Trực tiếp · phát $age';
  }

  @override
  String get mastermindFleetPublisherPausedTitle => 'Bộ phát tạm dừng';

  @override
  String mastermindFleetPublisherPausedBody(String time, String age) {
    return 'Phát lần cuối $time ($age). Điện thoại đang trực tuyến.';
  }

  @override
  String get mastermindFleetPhoneOfflineTitle => 'Điện thoại ngoại tuyến';

  @override
  String mastermindFleetPhoneOfflineBody(String time) {
    return 'Đang hiện dữ liệu $time. Đội máy có thể đã thay đổi.';
  }

  @override
  String mastermindFleetLastReached(String time) {
    return 'Kết nối đội máy lần cuối $time';
  }

  @override
  String mastermindFleetHeadlineRunningFailed(int running, int failed) {
    return '$running đang chạy, $failed lỗi';
  }

  @override
  String get mastermindFleetKpiFailed => 'Lỗi';

  @override
  String get mastermindFleetRecoveredTitle => 'Phục hồi hoặc đã hủy';

  @override
  String mastermindFleetRecoveredBreakdown(int cancelled, int quota, int recovered) {
    return '$cancelled trùng lặp · $quota sau hạn mức · $recovered chạy lại đạt';
  }

  @override
  String get mastermindProjectsWriteAnother => 'Viết tin khác';

  @override
  String get mastermindProjectsStillDelivers => 'Tin này vẫn được gửi khi máy nhận';

  @override
  String get mastermindProjectsAllThreads => 'Mọi luồng';

  @override
  String get mastermindProjectsCheckAgain => 'Kiểm tra lại';

  @override
  String get mastermindShipLiveCheckNow => 'Kiểm tra ngay';

  @override
  String get mastermindShipLiveChecking => 'Đang kiểm tra nguồn';

  @override
  String mastermindShipLiveCheckedAgo(String age) {
    return 'Đã kiểm tra $age trước';
  }

  @override
  String mastermindShipLiveSources(String count) {
    return '$count nguồn';
  }

  @override
  String get mastermindShipLiveFilterAll => 'Tất cả';

  @override
  String mastermindShipLiveFilterWaiting(String count) {
    return 'Chờ $count';
  }

  @override
  String mastermindShipLiveFilterFailing(String count) {
    return 'Lỗi $count';
  }

  @override
  String mastermindShipLiveFilterDoubtful(String count) {
    return 'Cũ $count';
  }

  @override
  String get mastermindShipLiveGroupPlatform => 'Nền tảng Tuturuuu';

  @override
  String get mastermindShipLiveGroupMobile => 'Di động';

  @override
  String get mastermindShipLiveGroupUpskii => 'Upskii';

  @override
  String get mastermindShipLiveGroupMasteryAi => 'Mastery AI';

  @override
  String get mastermindShipLiveGroupPktm => 'PKTM';

  @override
  String get mastermindShipLiveProduction => 'Prod';

  @override
  String get mastermindShipLiveStaging => 'Staging';

  @override
  String get mastermindShipLiveNotLive => 'Chưa chạy';

  @override
  String get mastermindShipLiveUnknown => 'Chưa rõ';

  @override
  String get mastermindShipLiveNoStaging => 'Không có';

  @override
  String get mastermindShipLiveDeployOk => 'Đã triển khai';

  @override
  String get mastermindShipLiveDeployFailed => 'Triển khai lỗi';

  @override
  String get mastermindShipLiveDeployRunning => 'Đang triển khai';

  @override
  String get mastermindShipLiveCiSuccess => 'CI đạt';

  @override
  String get mastermindShipLiveCiFailure => 'CI lỗi';

  @override
  String get mastermindShipLiveCiPending => 'CI đang chạy';

  @override
  String get mastermindShipLiveCiNone => 'Chưa rõ CI';

  @override
  String mastermindShipLiveIct(String time) {
    return '$time ICT';
  }

  @override
  String mastermindShipLiveWorkerRuns(String sha) {
    return 'Worker đang chạy $sha';
  }

  @override
  String get mastermindShipLivePendingUnknown => 'Chờ: chưa rõ';

  @override
  String get mastermindShipLiveUpToDate => 'Đã cập nhật';

  @override
  String mastermindShipLivePendingCommits(String count, String age) {
    return '$count commit đang chờ, cũ nhất $age';
  }

  @override
  String mastermindShipLivePendingCount(String count) {
    return '$count commit đang chờ';
  }

  @override
  String get mastermindShipLiveFreshNever => 'chưa';

  @override
  String mastermindShipLiveFreshStale(String age) {
    return '$age, cũ';
  }

  @override
  String get mastermindShipLiveFreshPartial => 'một phần';

  @override
  String get mastermindShipLiveChipsGithub => 'Triển khai · CI';

  @override
  String get mastermindShipLiveChipsCloudflare => 'Workers';

  @override
  String get mastermindShipLiveNotConfigured => 'Chưa cấu hình nguồn';

  @override
  String mastermindShipLivePartial(String sources) {
    return 'Thiếu dữ liệu $sources. Các dòng liên quan ghi Một phần.';
  }

  @override
  String get mastermindShipLiveErrorTitle => 'Không nguồn nào kết nối được';

  @override
  String mastermindShipLiveErrorBody(String time) {
    return 'Lần kiểm tra tốt gần nhất $time ICT. Các dòng được ẩn, không hiển thị như hiện tại.';
  }

  @override
  String get mastermindShipLiveErrorNever => 'Chưa nguồn nào phản hồi. Các dòng được ẩn, không hiển thị như hiện tại.';

  @override
  String get mastermindShipLiveTryAgain => 'Thử lại';

  @override
  String mastermindShipLiveViewStale(String time) {
    return 'Xem bản lúc $time, có đánh dấu cũ';
  }

  @override
  String get mastermindShipLiveEmptyTitle => 'Chưa có lần kiểm tra nào';

  @override
  String get mastermindShipLiveEmptyBody => 'Bộ thu thập ghi bản đầu tiên trong vòng hai phút sau khi được bật. Kiểm tra ngay sẽ chạy ngay lập tức.';

  @override
  String get mastermindShipLiveCheckDone => 'Vừa kiểm tra xong';

  @override
  String mastermindShipLiveCheckLimited(String seconds) {
    return 'Vừa kiểm tra xong. Thử lại sau $seconds giây.';
  }

  @override
  String get mastermindShipLiveCheckStopped => 'Bộ thu thập đang dừng.';

  @override
  String get mastermindShipLiveCheckUnconfigured => 'Chưa cấu hình Kiểm tra ngay.';

  @override
  String get mastermindShipLiveCheckFailed => 'Lần kiểm tra chưa xong. Các dòng giữ thời điểm cũ.';

  @override
  String get mastermindShipLiveCheckDisabled => 'Bộ thu thập chưa được bật.';

  @override
  String get mastermindShipLiveLoadTitle => 'Không có dữ liệu Phát hành';

  @override
  String get mastermindShipLiveLoadBody => 'Lần đọc gần nhất thất bại. Các dòng được ẩn thay vì hiển thị như hiện tại.';

  @override
  String get mastermindShipLiveViewLast => 'Xem bản gần nhất, có đánh dấu cũ';

  @override
  String mastermindShipLiveSplit(String percent) {
    return '$percent% lưu lượng';
  }

  @override
  String get mastermindShipLiveLoadStaleBody => 'Lần đọc gần nhất thất bại. Đang hiển thị bản gần nhất, có đánh dấu cũ.';

  @override
  String get mastermindProjectsVerifyDevice => 'Xác minh bằng thiết bị này';

  @override
  String get mastermindProjectsStepUpReason => 'Xác minh để gửi trả lời';

  @override
  String get mastermindProjectsStepUpCode => 'Mã sáu chữ số';

  @override
  String get mastermindProjectsStepUpVerify => 'Xác minh';

  @override
  String get mastermindProjectsStepUpFailed => 'Chưa xác minh được. Hãy thử lại.';

  @override
  String get mastermindSecretRequestTitle => 'Yêu cầu bí mật';

  @override
  String get mastermindSecretPairTitle => 'Ghép nối máy';

  @override
  String get mastermindSecretProvide => 'Cung cấp';

  @override
  String get mastermindSecretPairAction => 'Ghép nối';

  @override
  String get mastermindSecretMachine => 'Máy';

  @override
  String get mastermindSecretPurpose => 'Mục đích';

  @override
  String get mastermindSecretCommand => 'Lệnh';

  @override
  String get mastermindSecretRemote => 'Lệnh từ xa, mỗi dòng một đối số';

  @override
  String get mastermindSecretOutput => 'Đầu ra';

  @override
  String get mastermindSecretOutputWithheld => 'Bị bỏ đi. Agent không bao giờ thấy.';

  @override
  String get mastermindSecretOutputAgent => 'Chuyển cho agent';

  @override
  String get mastermindSecretRequester => 'Bên yêu cầu';

  @override
  String mastermindSecretReported(String id) {
    return '$id, do máy báo';
  }

  @override
  String mastermindSecretLaneFleetData(String title) {
    return 'Luồng $title, theo dữ liệu đội máy';
  }

  @override
  String get mastermindSecretRequestCode => 'Mã yêu cầu';

  @override
  String get mastermindSecretMachineKey => 'Khóa của máy';

  @override
  String get mastermindSecretValuePlaceholder => 'Giá trị bí mật';

  @override
  String get mastermindSecretSend => 'Mã hóa và gửi';

  @override
  String get mastermindSecretDecline => 'Từ chối';

  @override
  String get mastermindSecretTooLong => 'Tối đa 4096 byte.';

  @override
  String get mastermindSecretStepUpReason => 'Xác minh để trả lời yêu cầu bí mật';

  @override
  String get mastermindSecretCodeLabel => 'Mã ghép nối từ máy';

  @override
  String get mastermindSecretCodePlaceholder => 'XXXX-XXXX-XXXX-XXXX';

  @override
  String get mastermindSecretCodeMalformed => 'Hãy nhập đủ 16 ký tự.';

  @override
  String mastermindSecretCodeWrong(int count) {
    return 'Mã không khớp. Còn $count lần thử.';
  }

  @override
  String get mastermindSecretBlockUnsupported => 'Nhập bí mật cần iOS 17 trở lên.';

  @override
  String get mastermindSecretBlockSignedOut => 'Hãy đăng nhập lại để trả lời.';

  @override
  String get mastermindSecretBlockIdMismatch => 'Mã yêu cầu đã ký không khớp với thẻ này.';

  @override
  String get mastermindSecretBlockPendingPin => 'Máy này chưa xác nhận ghép nối.';

  @override
  String get mastermindSecretBlockKeyChanged => 'Khóa của máy này đã đổi. Hãy ghép nối lại.';

  @override
  String get mastermindSecretBlockBadSignature => 'Chữ ký của máy không hợp lệ.';

  @override
  String get mastermindSecretBlockNotInAudience => 'Máy này không chấp nhận khóa của điện thoại này. Hãy ghép nối lại.';

  @override
  String get mastermindSecretBlockQuoting => 'Lệnh từ xa không khớp với lệnh SSH sẽ chạy.';

  @override
  String get mastermindSecretBlockExpiring => 'Không còn đủ thời gian để trả lời.';

  @override
  String get mastermindSecretBlockLocked => 'Sai mã quá nhiều lần. Hãy bắt đầu ghép nối mới trên máy.';

  @override
  String get mastermindSecretBlockNotDelivered => 'Câu trả lời bị từ chối. Không có gì đến được máy.';

  @override
  String get mastermindSecretBlockForbidden => 'Tài khoản này không thể trả lời yêu cầu của đội máy.';

  @override
  String get mastermindSecretBlockFailed => 'Không thể mã hóa hoặc gửi câu trả lời.';

  @override
  String get mastermindSecretNeedsPairing => 'Hãy ghép nối máy này trước khi nó có thể yêu cầu bí mật.';

  @override
  String get mastermindSecretRetrying => 'Đang kết nối lại';

  @override
  String get mastermindSecretSent => 'Đã gửi';

  @override
  String get mastermindSecretPairSent => 'Đang chờ máy xác nhận';

  @override
  String get mastermindSecretPickedUp => 'Máy đã nhận';

  @override
  String get mastermindSecretOutcomeDelivered => 'Đã ghi vào đầu vào của lệnh';

  @override
  String get mastermindSecretOutcomeFailed => 'Lệnh không nhận được';

  @override
  String get mastermindSecretOutcomeDeclined => 'Đã từ chối';

  @override
  String get mastermindSecretOutcomeExpired => 'Đã hết hạn';

  @override
  String get mastermindSecretOutcomeCancelled => 'Đã hủy trên máy';

  @override
  String get mastermindSecretOutcomePaired => 'Đã ghép nối';

  @override
  String get mastermindSecretOutcomeNotMine => 'Đã kết thúc mà không dùng câu trả lời từ điện thoại này';

  @override
  String get mastermindSecretOutcomeUnverified => 'Không xác minh được kết quả từ máy';

  @override
  String get mastermindSecretClosed => 'Yêu cầu này đã đóng';

  @override
  String get mastermindSecretForget => 'Quên máy này';

  @override
  String get mastermindSecretClose => 'Đóng';

  @override
  String get mastermindFleetInboxHistoryTab => 'Lịch sử';

  @override
  String get mastermindFleetHistoryEmpty => 'Chưa có câu trả lời nào trong ngày qua';

  @override
  String get mastermindFleetHistoryToday => 'Hôm nay';

  @override
  String get mastermindFleetHistoryYesterday => 'Hôm qua';

  @override
  String mastermindFleetHistoryByYou(String channel) {
    return 'Bạn · $channel';
  }

  @override
  String get mastermindFleetChannelMastermind => 'Mastermind';

  @override
  String get mastermindFleetChannelWhatsapp => 'WhatsApp';

  @override
  String get mastermindFleetChannelCli => 'CLI';

  @override
  String get mastermindFleetHistoryRetrying => 'Đang thử lại';

  @override
  String mastermindFleetHistoryDelivered(String name) {
    return 'Đã gửi tới $name';
  }

  @override
  String get mastermindFleetHistoryWithdrawn => 'Đã rút lại';

  @override
  String get mastermindFleetHistoryWithdrawnStatus => 'Đã đóng, không cần trả lời';

  @override
  String get mastermindFleetHistoryResolved => 'Đã xử lý';

  @override
  String get mastermindFleetHistoryResolvedStatus => 'Đã xử lý ngoài Hộp thư';

  @override
  String get mastermindFleetHistoryAnswer => 'Câu trả lời';

  @override
  String get mastermindFleetHistoryVia => 'Qua';

  @override
  String get mastermindFleetHistoryWhen => 'Lúc';

  @override
  String get mastermindFleetHistoryStatus => 'Trạng thái';

  @override
  String mastermindFleetHistoryTimeIct(String time) {
    return '$time (giờ VN)';
  }

  @override
  String mastermindFleetOptionsCount(int count) {
    return '$count lựa chọn';
  }

  @override
  String get mastermindFleetFreeTextHint => 'Trả lời bằng lời của bạn';

  @override
  String get mastermindFleetReviewHint => 'Duyệt hoặc yêu cầu chỉnh sửa';

  @override
  String get mastermindFleetLoginHint => 'Cần đăng nhập';

  @override
  String mastermindFleetNotDelivered(String answer) {
    return 'Chưa gửi được: $answer';
  }

  @override
  String mastermindFleetNotDeliveredYet(String answer) {
    return 'Chưa gửi tới nơi: $answer';
  }

  @override
  String get mastermindFleetRetry => 'Thử lại';

  @override
  String get mastermindFleetMockupBadge => 'Bản mẫu';

  @override
  String get mastermindFleetOpenDecision => 'Mở quyết định';

  @override
  String get mastermindFleetDecisionTitle => 'Quyết định';

  @override
  String mastermindFleetPosition(int index, int total) {
    return '$index/$total';
  }

  @override
  String get mastermindFleetPreviousDecision => 'Quyết định trước';

  @override
  String get mastermindFleetNextDecision => 'Quyết định tiếp theo';

  @override
  String mastermindFleetUpNext(String title) {
    return 'Tiếp theo: $title';
  }

  @override
  String get mastermindFleetYourOptions => 'Các lựa chọn';

  @override
  String get mastermindFleetChooseOption => 'Chọn phương án này';

  @override
  String mastermindFleetConfirmSend(String name) {
    return 'Gửi cho $name';
  }

  @override
  String get mastermindFleetCancel => 'Hủy';

  @override
  String mastermindFleetAnsweredToast(String answer) {
    return 'Đã trả lời: $answer';
  }

  @override
  String get mastermindFleetDecisionGone => 'Quyết định này đã đóng';

  @override
  String get mastermindFleetBackToInbox => 'Về Hộp thư';

  @override
  String get mastermindFleetAsked => 'Đã hỏi';

  @override
  String get mastermindFleetYourAnswer => 'Câu trả lời của bạn';

  @override
  String get mastermindFleetApproveOption => 'Duyệt';

  @override
  String mastermindFleetApproveDescription(String name) {
    return 'Báo $name tiến hành như mô tả.';
  }

  @override
  String mastermindFleetChangesDescription(String name) {
    return 'Viết điều cần sửa. $name sẽ chỉnh lại và hỏi lại bạn.';
  }

  @override
  String get mastermindFleetMockupPrivate => 'Bản mẫu · chỉ bạn xem được';

  @override
  String get mastermindFleetMockupOpenFullScreen => 'Mở toàn màn hình';

  @override
  String get mastermindFleetMockupClose => 'Đóng bản xem trước';

  @override
  String get mastermindFleetMockupReload => 'Tải lại';

  @override
  String get mastermindFleetMockupFooter => 'Tải bằng tài khoản của bạn từ liên kết riêng. Liên kết bên trong không mở ra ngoài.';

  @override
  String get mastermindFleetMockupLabel => 'Bản xem trước. Mở toàn màn hình.';

  @override
  String get mastermindFleetNotSentAnswered => 'Chưa gửi: đã có câu trả lời khác trong lúc bạn viết';

  @override
  String get mastermindFleetNotSentClosed => 'Chưa gửi: quyết định này đã đóng';

  @override
  String get mastermindFleetCopyText => 'Sao chép nội dung';

  @override
  String get mastermindMobileIssueNew => 'Sự cố mới trên thiết bị di động';

  @override
  String get mastermindMobileIssueRegression => 'Sự cố di động tái diễn';

  @override
  String get mastermindMobileIssueSpike => 'Số báo cáo sự cố di động tăng đột biến';

  @override
  String get mastermindMobileIssueTest => 'Kiểm thử chẩn đoán di động';

  @override
  String mastermindMobileIssueDetail(String platform, int build, int count, String issueId) {
    return '$platform bản dựng $build · $count báo cáo · $issueId';
  }

  @override
  String get mastermindSecretSectionTitle => 'Yêu cầu bí mật';

  @override
  String get mastermindSecretDecisionsSectionTitle => 'Quyết định';

  @override
  String get mastermindSecretCardHint => 'Mã hóa đầu cuối · mở trang nhập bảo mật';

  @override
  String get mastermindSecretPairCardHint => 'Nhập mã ghép nối hiển thị trên máy này';

  @override
  String authLegalFooter(String terms, String privacy) {
    return 'Khi tiếp tục, bạn đồng ý với $terms và $privacy.';
  }

  @override
  String get authTermsLink => 'Điều khoản';

  @override
  String get authPrivacyLink => 'Chính sách quyền riêng tư';

  @override
  String get accountCurrentPlan => 'Gói hiện tại';

  @override
  String get accountFreePlan => 'Miễn phí';

  @override
  String get accountFeedback => 'Phản hồi';

  @override
  String get authAccountsTitle => 'Tài khoản';

  @override
  String get authManageShort => 'Quản lý';

  @override
  String get authSessionExpired => 'Phiên đã hết hạn';

  @override
  String get authSwitchReloadNote => 'Khi chuyển, ứng dụng tải lại theo tài khoản đó. Không có gì được mang sang.';

  @override
  String get loginWelcomeTitle => 'Chào mừng đến với Tuturuuu';

  @override
  String get loginWelcomeSubtitle => 'Đăng nhập hoặc tạo tài khoản, chỉ cần một bước.';

  @override
  String get loginContinue => 'Tiếp tục';

  @override
  String get loginEmailPlaceholder => 'Địa chỉ email';

  @override
  String get loginOtherWays => 'Cách đăng nhập khác';

  @override
  String get loginCheckEmailTitle => 'Kiểm tra email của bạn';

  @override
  String loginCodeSentTo(String email) {
    return 'Đã gửi mã đến $email';
  }

  @override
  String loginResendIn(String time) {
    return 'Gửi lại sau $time';
  }

  @override
  String get loginUsePassword => 'Dùng mật khẩu';

  @override
  String get loginUseEmailCode => 'Dùng mã qua email';

  @override
  String get loginPasswordTitle => 'Nhập mật khẩu';

  @override
  String get loginContinueWithEmailTitle => 'Tiếp tục với email';

  @override
  String get mfaTwoStepTitle => 'Xác minh hai bước';

  @override
  String get requiredMfaOpenAuthenticator => 'Mở trong ứng dụng xác thực';

  @override
  String get requiredMfaCopySecret => 'Sao chép khóa thiết lập';

  @override
  String get requiredMfaSecretCopied => 'Đã sao chép khóa thiết lập';

  @override
  String get requiredMfaOpenFailed => 'Không có ứng dụng xác thực nào mở được liên kết này. Hãy sao chép khóa thiết lập.';

  @override
  String get requiredMfaCodeHint => 'Sau đó nhập mã 6 chữ số mà ứng dụng hiển thị.';

  @override
  String get authShowPassword => 'Hiện mật khẩu';

  @override
  String get authHidePassword => 'Ẩn mật khẩu';

  @override
  String get onboardingSkip => 'Để sau';

  @override
  String get onboardingContinue => 'Tiếp tục';

  @override
  String get onboardingFinish => 'Hoàn tất';

  @override
  String get onboardingProfileTitle => 'Hồ sơ của bạn';

  @override
  String get onboardingProfileSubtitle => 'Đồng đội sẽ thấy bạn như thế này.';

  @override
  String get onboardingChangePhoto => 'Đổi ảnh';

  @override
  String get onboardingPhotoFailed => 'Chưa đổi được ảnh. Bạn có thể thử lại trong hồ sơ.';

  @override
  String get onboardingDisplayName => 'Tên hiển thị';

  @override
  String get onboardingDisplayNamePlaceholder => 'Tên của bạn';

  @override
  String get onboardingDisplayNameFailed => 'Chưa lưu được tên. Bạn có thể đổi sau trong hồ sơ.';

  @override
  String get onboardingLanguage => 'Ngôn ngữ';

  @override
  String get onboardingAppearance => 'Giao diện';

  @override
  String get onboardingThemeLight => 'Sáng';

  @override
  String get onboardingThemeDark => 'Tối';

  @override
  String get onboardingThemeAuto => 'Tự động';

  @override
  String get onboardingProductNews => 'Tin tức sản phẩm qua email';

  @override
  String get onboardingProductNewsOff => 'Tắt cho đến khi bạn bật';

  @override
  String get onboardingProductNewsSoon => 'Sắp ra mắt. Tùy chọn này vẫn tắt cho đến khi bạn có thể chọn.';

  @override
  String get onboardingSpaceTitle => 'Thiết lập không gian';

  @override
  String get onboardingSpaceSubtitle => 'Không gian cá nhân đã sẵn sàng.';

  @override
  String onboardingInvitedBy(String name) {
    return '$name đã mời bạn';
  }

  @override
  String get onboardingInvitePending => 'Lời mời đang chờ';

  @override
  String get onboardingJoin => 'Tham gia';

  @override
  String get onboardingJoined => 'Đã tham gia';

  @override
  String get onboardingJoinFailed => 'Chưa tham gia được. Hãy thử lại trong Thông báo.';

  @override
  String get onboardingJustMe => 'Chỉ mình tôi';

  @override
  String get onboardingJustMeSubtitle => 'Giữ không gian cá nhân';

  @override
  String get onboardingWithTeam => 'Cùng nhóm của tôi';

  @override
  String get onboardingWithTeamSubtitle => 'Tạo không gian làm việc chung';

  @override
  String get onboardingWorkspaceName => 'Tên không gian làm việc';

  @override
  String get onboardingWorkspaceNamePlaceholder => 'Ví dụ: Lotus Design Lab';

  @override
  String get onboardingSpaceHelp => 'Bạn có thể mời mọi người sau trong không gian làm việc.';

  @override
  String get onboardingInterestsTitle => 'Điều gì đưa bạn đến đây?';

  @override
  String get onboardingInterestsSubtitle => 'Chọn bất kỳ. Chúng tôi sẽ đưa các ứng dụng này lên đầu.';

  @override
  String get onboardingInterestsGroup => 'Mối quan tâm';

  @override
  String get onboardingInterestCalendar => 'Lên kế hoạch mỗi ngày';

  @override
  String get onboardingInterestTasks => 'Hoàn thành công việc';

  @override
  String get onboardingInterestChat => 'Làm việc nhóm';

  @override
  String get onboardingInterestEducation => 'Dạy hoặc học';

  @override
  String get onboardingInterestFinance => 'Quản lý chi tiêu';

  @override
  String get onboardingInterestMira => 'Hỏi trợ lý';

  @override
  String get onboardingAppCalendar => 'Lịch';

  @override
  String get onboardingAppTasks => 'Công việc';

  @override
  String get onboardingAppChat => 'Trò chuyện';

  @override
  String get onboardingAppEducation => 'Giáo dục';

  @override
  String get onboardingAppFinance => 'Tài chính';

  @override
  String get onboardingAppMira => 'Mira';

  @override
  String onboardingDoneTitle(String name) {
    return 'Bạn đã sẵn sàng, $name';
  }

  @override
  String get onboardingDoneTitleNoName => 'Bạn đã sẵn sàng';

  @override
  String onboardingDoneSubtitle(String workspace) {
    return '$workspace đã sẵn sàng.';
  }

  @override
  String get onboardingNextTask => 'Thêm công việc đầu tiên';

  @override
  String get onboardingNextCalendar => 'Kết nối lịch';

  @override
  String get onboardingNextNotifications => 'Bật thông báo';

  @override
  String get onboardingOpenApp => 'Mở Tuturuuu';

  @override
  String get inventoryStockOut => 'Hết hàng';

  @override
  String get inventoryStockIn => 'Còn hàng';

  @override
  String inventoryStockLowQuantity(Object quantity) {
    return '$quantity · Sắp hết';
  }

  @override
  String inventoryItemLocations(num count) {
    return '$count vị trí';
  }

  @override
  String inventoryPriceFrom(Object price) {
    return 'Từ $price';
  }

  @override
  String get inventoryFilterCategory => 'Danh mục';

  @override
  String get inventoryFilterWarehouse => 'Kho';

  @override
  String get inventoryFilterStock => 'Tồn kho';

  @override
  String get inventoryFilterAllCategories => 'Tất cả danh mục';

  @override
  String get inventoryFilterAllWarehouses => 'Tất cả kho';

  @override
  String get inventoryFilterAnyStock => 'Mọi mức tồn';

  @override
  String get inventoryFilterLowStock => 'Sắp hết';

  @override
  String get inventoryFiltersClear => 'Xóa bộ lọc';

  @override
  String get inventoryFiltersNoMatch => 'Không có sản phẩm khớp bộ lọc';

  @override
  String get inventoryFilterOptionsFailed => 'Không thể tải tùy chọn lọc';

  @override
  String get inventorySortTitle => 'Sắp xếp theo';

  @override
  String get inventorySortNewest => 'Mới nhất';

  @override
  String get inventorySortOldest => 'Cũ nhất';

  @override
  String get inventorySortNameAsc => 'Tên A–Z';

  @override
  String get inventorySortNameDesc => 'Tên Z–A';

  @override
  String get inventoryDetailEmpty => 'Chọn một sản phẩm';

  @override
  String get inventoryDetailStock => 'Tồn kho theo vị trí';

  @override
  String get inventoryDetailHistory => 'Lịch sử tồn kho';

  @override
  String get inventoryDetailHistoryEmpty => 'Chưa có thay đổi tồn kho';

  @override
  String get inventoryDetailHistoryFailed => 'Không thể tải lịch sử tồn kho';

  @override
  String get inventoryDetailLoadMore => 'Tải thêm';

  @override
  String get inventoryDetailInfo => 'Chi tiết';

  @override
  String get inventoryDetailNotFound => 'Sản phẩm này không còn tồn tại';

  @override
  String get inventoryDetailLoadFailed => 'Không thể tải sản phẩm này';

  @override
  String get inventoryDetailOnHand => 'Hiện có';

  @override
  String get inventoryDetailLocations => 'Vị trí';

  @override
  String get inventoryDetailPrice => 'Giá';

  @override
  String get inventoryDetailCreated => 'Ngày tạo';

  @override
  String inventoryDetailMinimum(Object amount) {
    return 'Tối thiểu $amount';
  }

  @override
  String inventoryHistoryBy(Object name) {
    return 'bởi $name';
  }

  @override
  String inventoryHistoryFor(Object name) {
    return 'cho $name';
  }

  @override
  String get inventoryImageAdd => 'Thêm ảnh';

  @override
  String get inventoryImageReplace => 'Đổi ảnh';

  @override
  String get inventoryImageRemove => 'Xóa ảnh';

  @override
  String get inventoryImageCamera => 'Chụp ảnh';

  @override
  String get inventoryImageLibrary => 'Chọn từ thư viện';

  @override
  String get inventoryImageUploading => 'Đang tải ảnh lên';

  @override
  String get inventoryImageFailed => 'Không thể tải ảnh lên';

  @override
  String get inventoryImageUnsupported => 'Chọn ảnh JPEG, PNG, WebP hoặc GIF dưới 8 MB';

  @override
  String get inventoryStockNeedsOnline => 'Cần kết nối mạng để điều chỉnh tồn kho. Thay đổi của bạn vẫn còn; hãy lưu lại khi có mạng.';

  @override
  String get inventoryStockChanged => 'Tồn kho đã thay đổi kể từ khi bạn mở. Số lượng mới nhất đang hiển thị; hãy kiểm tra và lưu lại.';

  @override
  String inventoryFilterNoLoadedMatch(Object count) {
    return 'Không có kết quả trong $count sản phẩm đầu tiên';
  }

  @override
  String get inventoryFilterSearchMore => 'Tìm thêm sản phẩm';

  @override
  String get inventoryFilterSearching => 'Đang tìm thêm sản phẩm…';

  @override
  String inventoryFilterShowingFrom(Object count) {
    return 'Đang hiện kết quả trong $count sản phẩm đầu tiên';
  }

  @override
  String get inventoryProductWholeNumber => 'Nhập số nguyên';

  @override
  String get taskCollabComments => 'Bình luận';

  @override
  String get taskCollabNoComments => 'Chưa có bình luận';

  @override
  String get taskCollabCommentsLoadFailed => 'Không thể tải bình luận';

  @override
  String get taskCollabCommentPlaceholder => 'Viết bình luận bằng Markdown';

  @override
  String get taskCollabComment => 'Bình luận';

  @override
  String get taskCollabCommentFailed => 'Không thể lưu bình luận';

  @override
  String get taskCollabEdited => 'đã sửa';

  @override
  String get taskCollabDeleteCommentTitle => 'Xóa bình luận này?';

  @override
  String get taskCollabDeleteCommentDescription => 'Bình luận này sẽ bị xóa khỏi công việc. Hành động này không thể hoàn tác.';

  @override
  String get taskCollabUnknownUser => 'Người dùng không xác định';

  @override
  String get taskCollabLinkedResources => 'Tài nguyên liên kết';

  @override
  String get taskCollabAddLink => 'Thêm liên kết';

  @override
  String get taskCollabLinkUrlPlaceholder => 'Dán liên kết';

  @override
  String get taskCollabLinkUrlInvalid => 'Nhập liên kết https hợp lệ';

  @override
  String get taskCollabAdd => 'Thêm';

  @override
  String get taskCollabNoLinks => 'Chưa có tài nguyên liên kết';

  @override
  String get taskCollabLinksLoadFailed => 'Không thể tải tài nguyên liên kết';

  @override
  String get taskCollabLinkFailed => 'Không thể cập nhật tài nguyên liên kết';

  @override
  String get taskCollabRemoveLink => 'Gỡ liên kết';

  @override
  String get taskCollabLegacyLinkHint => 'Chỉnh sửa qua trường liên kết của công việc';

  @override
  String taskCollabLinkKind(String kind) {
    String _temp0 = intl.Intl.selectLogic(
      kind,
      {
        'pullRequest': 'Pull request',
        'commit': 'Commit',
        'ciRun': 'Lượt chạy CI',
        'issue': 'Issue',
        'doc': 'Tài liệu',
        'other': 'Liên kết',
      },
    );
    return '$_temp0';
  }

  @override
  String taskCollabLinkState(String state) {
    String _temp0 = intl.Intl.selectLogic(
      state,
      {
        'open': 'Đang mở',
        'closed': 'Đã đóng',
        'merged': 'Đã gộp',
        'draft': 'Bản nháp',
        'success': 'Thành công',
        'failure': 'Thất bại',
        'pending': 'Đang chờ',
        'cancelled': 'Đã hủy',
        'other': '',
      },
    );
    return '$_temp0';
  }

  @override
  String get taskCollabActivity => 'Hoạt động';

  @override
  String get taskCollabNoActivity => 'Chưa có hoạt động nào';

  @override
  String get taskCollabActivityLoadFailed => 'Không thể tải hoạt động';

  @override
  String taskCollabEvent(String type) {
    String _temp0 = intl.Intl.selectLogic(
      type,
      {
        'comment_added': 'đã bình luận',
        'comment_updated': 'đã sửa một bình luận',
        'comment_deleted': 'đã xóa một bình luận',
        'link_added': 'đã liên kết',
        'link_removed': 'đã gỡ liên kết',
        'external_imported': 'đã nhập từ',
        'external_event': 'đã cập nhật issue',
        'task_created': 'đã tạo công việc',
        'assignee_added': 'đã giao cho',
        'assignee_removed': 'đã hủy giao cho',
        'label_added': 'đã thêm nhãn',
        'label_removed': 'đã xóa nhãn',
        'project_linked': 'đã liên kết với dự án',
        'project_unlinked': 'đã hủy liên kết với dự án',
        'other': 'đã thực hiện một thay đổi không xác định',
      },
    );
    return '$_temp0';
  }

  @override
  String taskCollabFieldUpdated(String field) {
    String _temp0 = intl.Intl.selectLogic(
      field,
      {
        'name': 'đã cập nhật tên',
        'description': 'đã cập nhật mô tả',
        'priority': 'đã thay đổi mức độ ưu tiên',
        'end_date': 'đã cập nhật hạn chót',
        'start_date': 'đã đặt ngày bắt đầu',
        'estimation_points': 'đã cập nhật ước lượng',
        'list_id': 'đã di chuyển công việc',
        'completed': 'đã thay đổi trạng thái',
        'other': 'đã cập nhật một trường',
      },
    );
    return '$_temp0';
  }

  @override
  String get taskCollabViewSnapshot => 'Xem ảnh chụp & khôi phục';

  @override
  String get taskCollabSnapshotTitle => 'Ảnh Chụp Công Việc';

  @override
  String get taskCollabSnapshotLoadFailed => 'Không thể tải ảnh chụp';

  @override
  String get taskCollabNoChanges => 'Không có thay đổi so với hiện tại';

  @override
  String taskCollabFieldsChanged(int count) {
    return '$count trường khác biệt';
  }

  @override
  String get taskCollabSelectAll => 'Chọn tất cả';

  @override
  String get taskCollabDeselectAll => 'Bỏ chọn tất cả';

  @override
  String get taskCollabRevertWarning => 'Thao tác này sẽ tạo mục lịch sử mới ghi nhận việc khôi phục.';

  @override
  String taskCollabRevertSelected(int count) {
    return 'Khôi phục $count trường';
  }

  @override
  String get taskCollabReverting => 'Đang khôi phục...';

  @override
  String get taskCollabRevertSuccess => 'Đã khôi phục thành công các trường đã chọn';

  @override
  String get taskCollabRevertFailed => 'Khôi phục thất bại';

  @override
  String taskCollabField(String field) {
    String _temp0 = intl.Intl.selectLogic(
      field,
      {
        'name': 'Tên',
        'description': 'Mô tả',
        'priority': 'Mức độ ưu tiên',
        'startDate': 'Ngày bắt đầu',
        'endDate': 'Ngày đến hạn',
        'estimationPoints': 'Ước tính',
        'listId': 'Danh sách',
        'completed': 'Hoàn thành',
        'assignees': 'Người được giao',
        'labels': 'Nhãn',
        'projects': 'Dự án',
        'other': 'Trường',
      },
    );
    return '$_temp0';
  }

  @override
  String get taskCollabCompleted => 'Hoàn thành';

  @override
  String get taskCollabIncomplete => 'Chưa hoàn thành';

  @override
  String get taskCollabContentChanged => 'Nội dung đã thay đổi';

  @override
  String get taskCollabNone => 'Không có';

  @override
  String get taskCollabOffline => 'Bạn đang ngoại tuyến. Hãy thử lại khi có kết nối.';

  @override
  String get taskCollabForbidden => 'Bạn không có quyền thực hiện thao tác này.';

  @override
  String get taskCollabNotFound => 'Mục này không còn nữa.';

  @override
  String get taskShareTitle => 'Chia sẻ công việc';

  @override
  String get taskShareAddPeople => 'Thêm người';

  @override
  String get taskShareEmailHint => 'Email hoặc tên';

  @override
  String get taskSharePeopleWithAccess => 'Người có quyền truy cập';

  @override
  String get taskShareViewer => 'Người xem';

  @override
  String get taskShareEditor => 'Người chỉnh sửa';

  @override
  String get taskShareGuest => 'Khách';

  @override
  String get taskShareRemove => 'Xóa';

  @override
  String get taskShareCopyLink => 'Sao chép liên kết';

  @override
  String get taskShareShareLink => 'Chia sẻ liên kết';

  @override
  String get taskShareAnyoneCanView => 'Bất kỳ ai có liên kết đều có thể xem';

  @override
  String get taskShareOnlyInvited => 'Chỉ người được mời';

  @override
  String get taskSharePublicAccess => 'Truy cập công khai';

  @override
  String get taskShareInviteOnly => 'Chỉ người được mời';

  @override
  String get taskSharePublicAccessInternalOnly => 'Truy cập công khai cho công việc hiện chỉ dành cho các nhóm nội bộ.';

  @override
  String get taskShareRevokeLink => 'Thu hồi liên kết';

  @override
  String get taskShareRevokeLinkTitle => 'Thu hồi liên kết này?';

  @override
  String get taskShareRevokeLinkDescription => 'Liên kết hiện tại sẽ ngừng hoạt động. Chia sẻ lại sẽ tạo liên kết mới.';

  @override
  String get taskShareLinkCopied => 'Đã sao chép liên kết';

  @override
  String get taskShareCreated => 'Đã tạo chia sẻ thành công';

  @override
  String get taskShareRemoved => 'Đã xóa chia sẻ';

  @override
  String get taskSharePermissionUpdated => 'Đã cập nhật quyền';

  @override
  String get taskShareLinkUpdated => 'Đã cập nhật liên kết chia sẻ';

  @override
  String get taskShareLinkDeleted => 'Đã xóa liên kết chia sẻ';

  @override
  String get taskShareInvalidEmail => 'Vui lòng nhập địa chỉ email hợp lệ';

  @override
  String get taskShareFailed => 'Không thể cập nhật chia sẻ';

  @override
  String get taskShareLoadFailed => 'Không thể tải mục này. Hãy kiểm tra kết nối và thử lại.';

  @override
  String get boardShareAction => 'Chia sẻ bảng';

  @override
  String boardShareTitle(Object name) {
    return 'Chia sẻ $name';
  }

  @override
  String get boardSharePublicTitle => 'Liên kết công khai';

  @override
  String get boardSharePublicDescription => 'Bất kỳ ai có liên kết này đều có thể xem bảng chỉ đọc đã được lược bỏ dữ liệu riêng tư mà không cần đăng nhập.';

  @override
  String get boardSharePublicEnable => 'Bật liên kết công khai';

  @override
  String get boardSharePublicDisable => 'Tắt';

  @override
  String get boardSharePublicEnabled => 'Đã bật liên kết bảng công khai';

  @override
  String get boardSharePublicDisabled => 'Đã tắt liên kết bảng công khai';

  @override
  String get boardSharePublicCopied => 'Đã sao chép liên kết bảng công khai';

  @override
  String get boardShareGuestsTitle => 'Khách trực tiếp của bảng';

  @override
  String get boardShareGuestsDescription => 'Mời người cụ thể bằng email vào bảng này mà không thêm họ làm thành viên không gian làm việc.';

  @override
  String get boardShareEmailPlaceholder => 'khach@example.com';

  @override
  String get boardShareCanView => 'Có thể xem';

  @override
  String get boardShareCanEdit => 'Có thể sửa';

  @override
  String get boardShareEmpty => 'Bảng này chưa được chia sẻ trực tiếp với ai.';

  @override
  String get boardShareSaved => 'Đã lưu chia sẻ bảng';

  @override
  String get boardShareRemoved => 'Đã xóa chia sẻ bảng';

  @override
  String get boardSharePermissionError => 'Bạn không có quyền xem mục này. Hãy yêu cầu quản trị viên cấp quyền quản lý dự án.';

  @override
  String get taskCollabOpenDiscussion => 'Bình luận, liên kết và hoạt động';

  @override
  String get calendarRecurrenceRepeat => 'Lặp lại';

  @override
  String get calendarRecurrenceNone => 'Không lặp lại';

  @override
  String get calendarRecurrenceDaily => 'Hàng ngày';

  @override
  String get calendarRecurrenceWeekly => 'Hàng tuần';

  @override
  String get calendarRecurrenceMonthly => 'Hàng tháng';

  @override
  String get calendarRecurrenceYearly => 'Hàng năm';

  @override
  String get calendarRecurrenceInterval => 'Mỗi';

  @override
  String calendarRecurrenceSummaryInterval(String frequency, int interval) {
    return '$frequency, mỗi $interval';
  }

  @override
  String get calendarRecurrenceWeekdays => 'Ngày trong tuần';

  @override
  String get calendarRecurrenceMonthPattern => 'Lặp theo';

  @override
  String get calendarRecurrenceMonthDayPattern => 'Ngày trong tháng';

  @override
  String get calendarRecurrenceMonthWeekdayPattern => 'Thứ trong tháng';

  @override
  String get calendarRecurrenceMonthDayOverflow => 'Khi tháng không có ngày này';

  @override
  String get calendarRecurrenceMonthDaySkip => 'Bỏ qua tháng đó';

  @override
  String get calendarRecurrenceMonthDayLast => 'Dùng ngày cuối tháng';

  @override
  String get calendarRecurrenceWeekIndex => 'Tuần nào';

  @override
  String get calendarRecurrenceOrdinal1 => 'Đầu tiên';

  @override
  String get calendarRecurrenceOrdinal2 => 'Thứ hai';

  @override
  String get calendarRecurrenceOrdinal3 => 'Thứ ba';

  @override
  String get calendarRecurrenceOrdinal4 => 'Thứ tư';

  @override
  String get calendarRecurrenceOrdinalLast => 'Cuối cùng';

  @override
  String get calendarRecurrenceMonth => 'Tháng';

  @override
  String get calendarRecurrenceEnding => 'Lặp lại đến';

  @override
  String get calendarRecurrenceEndNever => 'Không có ngày kết thúc';

  @override
  String get calendarRecurrenceEndCount => 'Số lần lặp';

  @override
  String get calendarRecurrenceEndUntil => 'Ngày kết thúc';

  @override
  String get calendarRecurrenceRelativeWeekdayHelp => 'Khi chọn nhiều thứ, mỗi tháng dùng ngày khớp sớm nhất trong tuần đã chọn. Ngày bắt đầu phải khớp quy tắc này.';

  @override
  String get calendarRecurrenceTimezone => 'Múi giờ';

  @override
  String get calendarRecurrenceScope => 'Áp dụng thay đổi cho';

  @override
  String get calendarRecurrenceScopeThis => 'Chỉ lần này';

  @override
  String get calendarRecurrenceScopeFuture => 'Lần này và các lần sau';

  @override
  String get calendarRecurrenceScopeAll => 'Toàn bộ chuỗi';

  @override
  String get calendarRecurrenceDelete => 'Xóa sự kiện lặp lại';

  @override
  String get calendarRecurrenceFutureReset => 'Các chỉnh sửa và lần hủy cho lần này và các lần tiếp theo sẽ được đặt lại khi bạn lưu.';

  @override
  String get calendarRecurrenceEdit => 'Sửa sự kiện lặp lại';

  @override
  String get calendarRecurrenceConflict => 'Chuỗi đã được thay đổi ở nơi khác. Tải lại trước khi lưu.';

  @override
  String get calendarRecurrenceReload => 'Tải lại chuỗi';

  @override
  String get calendarRecurrenceFailed => 'Không thể lưu thay đổi. Bản nháp được giữ lại; hãy thử lại.';

  @override
  String get calendarRecurrenceInvalid => 'Kiểm tra tiêu đề, ngày, múi giờ và cài đặt lặp lại.';

  @override
  String get calendarRecurrenceUnavailable => 'Sự kiện lặp lại này không khả dụng.';

  @override
  String get calendarRecurrenceOffline => 'Hãy kết nối Internet để thay đổi sự kiện lặp lại. Bản nháp được giữ lại.';

  @override
  String get calendarRecurrenceDenied => 'Bạn không có quyền thay đổi sự kiện trong lịch này.';

  @override
  String get calendarRecurrenceLoadFailed => 'Không thể tải các sự kiện lặp lại.';

  @override
  String get calendarRecurrenceProviderReadOnly => 'Không thể chỉnh sửa an toàn quy tắc lặp lại này tại đây. Hãy quản lý chuỗi sự kiện trong lịch gốc.';

  @override
  String get calendarRecurrenceSaving => 'Đang lưu…';

  @override
  String get tasksProgress => 'Tiến độ';

  @override
  String get tasksProgressGoals => 'Mục tiêu';

  @override
  String get tasksProgressLeaderboard => 'Bảng xếp hạng';

  @override
  String get tasksProgressQuickLog => 'Ghi nhanh';

  @override
  String get tasksProgressMember => 'Thành viên không gian làm việc';

  @override
  String get tasksProgressEmpty => 'Chưa có kết quả';

  @override
  String get tasksProgressUnavailable => 'Tiến độ công việc chưa khả dụng trong không gian này';

  @override
  String get tasksProgressLoadFailed => 'Không thể tải tiến độ công việc';

  @override
  String get tasksProgressMetric => 'Chỉ số';

  @override
  String get tasksProgressAmountHint => 'Ví dụ: 1,5';

  @override
  String get tasksProgressAmount => 'Giá trị';

  @override
  String get tasksProgressInvalidAmount => 'Nhập một số hợp lệ';

  @override
  String get tasksProgressNoteHint => 'Không bắt buộc';

  @override
  String get tasksProgressNote => 'Ghi chú';

  @override
  String get tasksProgressSaveFailed => 'Không thể xác nhận mục đã ghi. Hãy làm mới trước khi ghi lại.';

  @override
  String get calendarGuests => 'Khách mời';

  @override
  String get calendarGuestInvite => 'Mời khách';

  @override
  String get calendarGuestRemove => 'Xóa khách mời';

  @override
  String get calendarGuestSearch => 'Tìm người hoặc nhập email';

  @override
  String get calendarGuestGoing => 'Tham gia';

  @override
  String get calendarGuestMaybe => 'Có thể';

  @override
  String get calendarGuestDeclined => 'Từ chối';

  @override
  String get calendarGuestPending => 'Đang chờ phản hồi';

  @override
  String get calendarGuestEmpty => 'Không có kết quả';

  @override
  String get calendarGuestOffline => 'Kết nối Internet để quản lý lời mời';

  @override
  String get calendarGuestLimit => 'Đã đạt giới hạn lời mời';

  @override
  String get calendarGuestUnavailable => 'Thông tin khách mời chưa khả dụng';

  @override
  String get calendarGuestFailed => 'Không thể hoàn tất yêu cầu';

  @override
  String get officeSlidesTitle => 'Bài trình chiếu';

  @override
  String get officeSheetsTitle => 'Bảng tính';

  @override
  String get officeSlidesNew => 'Bài trình chiếu mới';

  @override
  String get officeSheetsNew => 'Bảng tính mới';

  @override
  String get officeSlidesAll => 'Tất cả bài trình chiếu';

  @override
  String get officeSheetsAll => 'Tất cả bảng tính';

  @override
  String get officeSlidesEmptyTitle => 'Chưa có bài trình chiếu';

  @override
  String get officeSlidesEmptyDescription => 'Tạo một bài trình chiếu để bắt đầu.';

  @override
  String get officeSheetsEmptyTitle => 'Chưa có bảng tính';

  @override
  String get officeSheetsEmptyDescription => 'Tạo một bảng tính để bắt đầu.';

  @override
  String get officeSlidesMore => 'Xem thêm bài trình chiếu';

  @override
  String get officeSheetsMore => 'Xem thêm bảng tính';

  @override
  String get officeSlidesSearchHint => 'Tìm bài trình chiếu';

  @override
  String get officeSheetsSearchHint => 'Tìm bảng tính';

  @override
  String get officeSearchEmpty => 'Không có kết quả phù hợp.';

  @override
  String get officeUnavailableTitle => 'Không khả dụng trong không gian làm việc này';

  @override
  String get officeUnavailableDescription => 'Quản trị viên không gian làm việc có thể bật ứng dụng này.';

  @override
  String get officeTitleLabel => 'Tiêu đề';

  @override
  String get officeSlidesTitlePlaceholder => 'Nhập tiêu đề bài trình chiếu';

  @override
  String get officeSheetsTitlePlaceholder => 'Nhập tiêu đề bảng tính';

  @override
  String get officeCreate => 'Tạo';

  @override
  String get officeRename => 'Đổi tên';

  @override
  String get officeArchive => 'Lưu trữ';

  @override
  String officeArchiveTitle(String title) {
    return 'Lưu trữ \"$title\"?';
  }

  @override
  String get officeArchiveMessage => 'Mục này sẽ bị ẩn khỏi danh sách với mọi người trong không gian làm việc.';

  @override
  String get officeItemActions => 'Thao tác khác';

  @override
  String get officeReadOnly => 'Chỉ đọc';

  @override
  String get officeSave => 'Lưu';

  @override
  String get officeSaved => 'Đã lưu';

  @override
  String get officeSaving => 'Đang lưu…';

  @override
  String get officeUnsaved => 'Thay đổi chưa lưu';

  @override
  String get officeSaveFailed => 'Không thể lưu';

  @override
  String get officeConflictTitle => 'Đã có phiên bản mới hơn';

  @override
  String get officeConflictDescription => 'Bản nháp vẫn còn ở đây. Hãy mở phiên bản mới nhất trước khi lưu lại.';

  @override
  String get officeConflictOpenLatest => 'Mở phiên bản mới nhất';

  @override
  String get officeDiscardTitle => 'Bỏ các thay đổi chưa lưu?';

  @override
  String get officeDiscardMessage => 'Các chỉnh sửa từ lần lưu gần nhất sẽ bị mất.';

  @override
  String get officeDiscard => 'Bỏ thay đổi';

  @override
  String get officeUnsupportedTitle => 'Không thể mở tệp này';

  @override
  String get officeUnsupportedDescription => 'Trình chỉnh sửa chưa hỗ trợ phiên bản nội dung này.';

  @override
  String get officeLoadErrorTitle => 'Không thể tải trang này';

  @override
  String get slidesSlides => 'Trang chiếu';

  @override
  String get slidesSlidesEmptyTitle => 'Chưa có trang chiếu';

  @override
  String get slidesSlidesEmptyDescription => 'Thêm Markdown để tạo trang chiếu.';

  @override
  String get slidesSource => 'Nguồn Markdown';

  @override
  String get slidesSourcePlaceholder => 'Viết nội dung trình chiếu bằng Markdown';

  @override
  String get slidesPreview => 'Xem trước';

  @override
  String get slidesPreviewEmpty => 'Không có trang chiếu để xem trước';

  @override
  String get slidesNotes => 'Ghi chú thuyết trình';

  @override
  String get slidesNotesEmpty => 'Không có ghi chú thuyết trình';

  @override
  String slidesNewHeading(int position) {
    return 'Trang chiếu $position';
  }

  @override
  String slidesPosition(int position, int total) {
    return 'Trang chiếu $position/$total';
  }

  @override
  String get slidesPresent => 'Trình chiếu';

  @override
  String get slidesPresentEmptyTitle => 'Chưa có trang nào để trình chiếu';

  @override
  String get slidesPresentEmptyDescription => 'Thêm trang vào bài để trình chiếu.';

  @override
  String get slidesPresentExit => 'Thoát trình chiếu';

  @override
  String get slidesPrevious => 'Trang trước';

  @override
  String get slidesNext => 'Trang tiếp theo';

  @override
  String get slidesAddSlide => 'Thêm trang chiếu';

  @override
  String get slidesEditTab => 'Chỉnh sửa';

  @override
  String slidesCount(int count) {
    return '$count trang chiếu';
  }

  @override
  String get sheetsFormula => 'Nội dung ô';

  @override
  String get sheetsFormulaPlaceholder => 'Nhập giá trị hoặc công thức';

  @override
  String get sheetsNameBox => 'Tham chiếu ô';

  @override
  String get sheetsAddSheet => 'Thêm trang tính';

  @override
  String get sheetsTabList => 'Trang tính';

  @override
  String sheetsNewSheetName(int position) {
    return 'Trang tính $position';
  }

  @override
  String get sheetsCellEditor => 'Chỉnh sửa ô';

  @override
  String get sheetsFormulaWebOnly => 'Được tính trên web';

  @override
  String get officeGroupToday => 'Hôm nay';

  @override
  String get officeGroupYesterday => 'Hôm qua';

  @override
  String get officeGroupWeek => '7 ngày trước';

  @override
  String get officeGroupEarlier => 'Trước đó';

  @override
  String get officeSortEdited => 'Chỉnh sửa gần nhất';

  @override
  String get officeSortTitle => 'Tiêu đề';

  @override
  String get officeSort => 'Sắp xếp';

  @override
  String get documentsFilterMine => 'Của tôi';

  @override
  String get documentsFilterShared => 'Của người khác';

  @override
  String get documentsFilterMeetings => 'Cuộc họp';

  @override
  String get documentsEmptyMine => 'Bạn chưa sở hữu tài liệu nào';

  @override
  String get documentsEmptyShared => 'Chưa có tài liệu nào từ thành viên khác';

  @override
  String get documentsEmptyMeetings => 'Chưa có tài liệu cuộc họp nào';

  @override
  String get appsHubSlidesDescription => 'Soạn bài trình chiếu bằng Markdown và trình bày.';

  @override
  String get appsHubSheetsDescription => 'Tạo bảng tính với công thức và nhiều trang tính.';

  @override
  String get settingsAboutSupportDescription => 'Phản hồi, ghi chú phát hành, giấy phép và phiên bản';

  @override
  String get settingsAboutSupportTitle => 'Giới thiệu & Hỗ trợ';

  @override
  String get settingsAccountsDescription => 'Quản lý nhiều tài khoản và chuyển đổi giữa chúng';

  @override
  String get settingsAccountsTitle => 'Tài khoản';

  @override
  String get settingsAppearanceThemeDescription => 'Tùy chỉnh giao diện và chủ đề của ứng dụng';

  @override
  String get settingsAppearanceThemeTitle => 'Giao diện & Chủ đề';

  @override
  String get settingsAppsDescription => 'Ứng dụng mặc định, lịch, tài chính và thư';

  @override
  String get settingsCurrentWorkspaceGroupTitle => 'Không gian làm việc hiện tại';

  @override
  String get settingsExperimentsDescription => 'Trải nghiệm các tính năng mới và nguyên mẫu trước khi phát hành';

  @override
  String get settingsExperimentsEmptyDescription => 'Chưa có tính năng thử nghiệm nào trong phiên bản này.';

  @override
  String get settingsExperimentsEmptyTitle => 'Chưa có thử nghiệm nào';

  @override
  String get settingsExperimentsTitle => 'Thử nghiệm';

  @override
  String get settingsGeneralPreferencesDescription => 'Ngôn ngữ, múi giờ, tương tác và hành vi ứng dụng';

  @override
  String get settingsInfrastructureDescription => 'Tài khoản quản trị và chính sách phiên bản di động';

  @override
  String get settingsInfrastructureTitle => 'Hạ tầng';

  @override
  String get settingsMiraDescription => 'Tùy chỉnh cách Mira giao tiếp và hoạt động';

  @override
  String get settingsMiraGroupTitle => 'Mira AI';

  @override
  String get settingsNotificationsDescription => 'Quản lý tùy chọn thông báo của bạn';

  @override
  String get settingsNotificationsTitle => 'Thông báo';

  @override
  String get settingsPrivacyOfflineDescription => 'Chế độ ngoại tuyến, dữ liệu đã lưu, đo từ xa và an toàn';

  @override
  String get settingsPrivacyOfflineTitle => 'Quyền riêng tư & Ngoại tuyến';

  @override
  String get settingsProfileSectionDescription => 'Quản lý thông tin hồ sơ của bạn';

  @override
  String get settingsSecurityDescription => 'Quản lý cài đặt bảo mật và tài khoản liên kết';

  @override
  String get settingsSecurityTitle => 'Bảo mật';

  @override
  String get settingsSessionsDescription => 'Quản lý các phiên đăng nhập và thiết bị đang hoạt động';

  @override
  String get settingsSessionsTitle => 'Phiên & Thiết bị';

  @override
  String get settingsSystemGroupTitle => 'Hệ thống';

  @override
  String get settingsUserGroupTitle => 'Hồ sơ';

  @override
  String get settingsWorkspaceGeneralDescription => 'Quản lý thông tin và cài đặt cơ bản của không gian làm việc';

  @override
  String get settingsWorkspaceGeneralTitle => 'Chung';

  @override
  String get appsHubLumenDescription => 'Dữ liệu có cấu trúc cục bộ, đồ thị tri thức và không gian nghiên cứu AI dùng khóa riêng';

  @override
  String get commonClose => 'Đóng';

  @override
  String get commonRemove => 'Gỡ bỏ';

  @override
  String get settingsExperimentsSubtitle => 'Trải nghiệm các tính năng mới trước khi phát hành rộng rãi. Mặc định đều tắt.';

  @override
  String get settingsExperimentsBadge => 'Thử nghiệm';

  @override
  String get settingsExperimentsEmpty => 'Chưa có tính năng thử nghiệm nào.';

  @override
  String get lumenTitle => 'Lumen';

  @override
  String get lumenExperimentDescription => 'Bật Lumen như một ứng dụng chuyên biệt cho dữ liệu có cấu trúc cục bộ, đồ thị tri thức và nghiên cứu AI.';

  @override
  String get lumenNavData => 'Dữ liệu';

  @override
  String get lumenNavChat => 'Trò chuyện';

  @override
  String get lumenNavStudio => 'Studio';

  @override
  String get lumenNavGraph => 'Đồ thị';

  @override
  String get lumenNavInsights => 'Phân tích';

  @override
  String get lumenNavLogs => 'Nhật ký';

  @override
  String get lumenNavGuide => 'Hướng dẫn';

  @override
  String get lumenNavSettings => 'Cài đặt Lumen';

  @override
  String get lumenProjectsTitle => 'Dự án Lumen';

  @override
  String get lumenProjectNew => 'Dự án mới';

  @override
  String get lumenProjectWorkspaceLabel => 'Nhóm không gian';

  @override
  String get lumenProjectWorkspacePlaceholder => 'Cá nhân';

  @override
  String get lumenProjectNameLabel => 'Tên dự án';

  @override
  String get lumenProjectNamePlaceholder => 'Nhập tên dự án';

  @override
  String get lumenAllData => 'Tất cả dữ liệu';

  @override
  String get lumenNewDatasetAction => 'Bộ dữ liệu mới';

  @override
  String get lumenNewDatasetTitle => 'Tạo bộ dữ liệu tùy chỉnh';

  @override
  String get lumenDatasetNameLabel => 'Tên bộ dữ liệu';

  @override
  String get lumenDatasetNamePlaceholder => 'VD: Bài báo nghiên cứu';

  @override
  String get lumenFieldsTitle => 'Các trường';

  @override
  String get lumenAddFieldPlaceholder => 'Tên trường';

  @override
  String get lumenFieldTypePlaceholder => 'Kiểu';

  @override
  String get lumenAddFieldAction => 'Thêm trường';

  @override
  String get lumenSearchRecordsPlaceholder => 'Tìm bản ghi...';

  @override
  String get lumenAddAction => 'Thêm';

  @override
  String get lumenGenerateAction => 'Tạo bằng AI';

  @override
  String get lumenAnalyzeAction => 'Phân tích';

  @override
  String get lumenImportExportAction => 'Nhập / Xuất';

  @override
  String get lumenAskAction => 'Hỏi AI';

  @override
  String lumenClearTagFilter(String tag) {
    return 'Thẻ: #$tag ×';
  }

  @override
  String get lumenRecordDeletedNotice => 'Đã xóa bản ghi.';

  @override
  String get lumenUndoAction => 'Hoàn tác';

  @override
  String get lumenEmptyDataTitle => 'Chưa có bản ghi nào';

  @override
  String get lumenEmptyDataBody => 'Tạo bản ghi thủ công, sinh dữ liệu mẫu ngoại tuyến hoặc bằng khóa AI của bạn, hay nạp kịch bản mẫu.';

  @override
  String get lumenLoadStarterScenario => 'Nạp dữ liệu mẫu';

  @override
  String get lumenSyntheticBadge => 'Tổng hợp';

  @override
  String lumenAddRecordTitle(String collection) {
    return 'Thêm vào $collection';
  }

  @override
  String get lumenCopyMarkdown => 'Sao chép MD';

  @override
  String get lumenCopiedMarkdown => 'Đã sao chép bản ghi dạng Markdown.';

  @override
  String get lumenDuplicate => 'Nhân bản';

  @override
  String get lumenConnectionsTitle => 'Liên kết';

  @override
  String get lumenLinkAction => 'Liên kết';

  @override
  String get lumenNoConnections => 'Chưa có liên kết trực tiếp nào.';

  @override
  String get lumenLinkRecordTitle => 'Liên kết bản ghi khác';

  @override
  String get lumenLinkTargetPlaceholder => 'Chọn bản ghi đích';

  @override
  String get lumenLinkLabel => 'Nhãn liên kết';

  @override
  String get lumenLinkLabelPlaceholder => 'VD: phụ thuộc, tham chiếu';

  @override
  String lumenHistoryTitle(int count) {
    return 'Lịch sử chỉnh sửa ($count)';
  }

  @override
  String lumenFieldSelectPlaceholder(String field) {
    return 'Chọn $field';
  }

  @override
  String lumenFieldTextPlaceholder(String field) {
    return 'Nhập $field';
  }

  @override
  String lumenFieldNumberPlaceholder(String field) {
    return 'Nhập số cho $field';
  }

  @override
  String get lumenWikilinkHint => 'Dùng [[Tên bản ghi]] để liên kết giữa các bộ sưu tập.';

  @override
  String lumenGenerateTitle(String collection) {
    return 'Tạo dữ liệu cho $collection';
  }

  @override
  String get lumenProviderPlaceholder => 'Chọn nhà cung cấp';

  @override
  String get lumenProviderOfflineSample => 'Dữ liệu mẫu ngoại tuyến';

  @override
  String get lumenGeneratePromptLabel => 'Mô tả yêu cầu';

  @override
  String get lumenGeneratePromptPlaceholder => 'Mô tả các bản ghi có cấu trúc cần tạo...';

  @override
  String get lumenGenerateCountLabel => 'Số lượng bản ghi (1–50)';

  @override
  String get lumenReviewBeforeAdding => 'Xem lại trước khi lưu';

  @override
  String lumenPreviewCount(int count) {
    return 'Xem trước ($count bản ghi)';
  }

  @override
  String lumenKeepSelected(int count) {
    return 'Lưu $count mục';
  }

  @override
  String lumenAnalyzeTitle(String collection) {
    return 'Phân tích $collection';
  }

  @override
  String lumenAnalyzeSummary(int total, int synthetic) {
    return '$total bản ghi ($synthetic tổng hợp)';
  }

  @override
  String lumenAnalyzeFieldStats(int filled, int missing, int unique) {
    return '$filled có giá trị · $missing trống · $unique duy nhất';
  }

  @override
  String get lumenImportExportTitle => 'Nhập & Xuất dữ liệu';

  @override
  String get lumenExportJson => 'Xuất JSON';

  @override
  String get lumenExportCsv => 'Xuất CSV';

  @override
  String get lumenExportCopiedJson => 'Đã sao chép JSON lumen-export v1 vào bộ nhớ tạm.';

  @override
  String get lumenExportCopiedCsv => 'Đã sao chép CSV vào bộ nhớ tạm.';

  @override
  String get lumenImportPasteLabel => 'Dán JSON lumen-export hoặc CSV';

  @override
  String get lumenImportPastePlaceholder => 'Dán nội dung JSON hoặc CSV tại đây...';

  @override
  String get lumenImportAction => 'Nhập';

  @override
  String lumenImportSuccess(int records, int collections) {
    return 'Đã nhập $records bản ghi vào $collections bộ sưu tập.';
  }

  @override
  String get lumenChatNew => 'Cuộc trò chuyện mới';

  @override
  String get lumenChatScopeTitle => 'Phạm vi trò chuyện';

  @override
  String get lumenStudioContextHint => 'Chọn ký ức hoặc kỹ năng Studio chia sẻ với cuộc trò chuyện này:';

  @override
  String get lumenScopeAll => 'Phạm vi: Tất cả dữ liệu';

  @override
  String get lumenModeResearch => 'Nghiên cứu';

  @override
  String get lumenModeThinking => 'Suy luận';

  @override
  String get lumenModeActionPlan => 'Kế hoạch hành động';

  @override
  String get lumenChatEmptyTitle => 'Hỏi đáp trên dữ liệu cục bộ';

  @override
  String get lumenChatEmptyBody => 'Bắt đầu cuộc trò chuyện gắn với các bộ sưu tập, bản ghi liên kết và ký ức Studio.';

  @override
  String get lumenChatInputPlaceholder => 'Đặt câu hỏi về dữ liệu của bạn...';

  @override
  String get lumenSendAction => 'Gửi';

  @override
  String get lumenActionPlanTitle => 'Đề xuất cập nhật bản ghi';

  @override
  String get lumenConfirmPlanAction => 'Xác nhận & áp dụng';

  @override
  String get lumenAcceptAction => 'Chấp nhận';

  @override
  String get lumenSkipAction => 'Bỏ qua';

  @override
  String get lumenStudioSubtitle => 'Ký ức, kỹ năng cục bộ theo dự án và Dreaming gợi ý liên kết.';

  @override
  String get lumenStudioMemoriesTitle => 'Ký ức';

  @override
  String get lumenStudioSkillsTitle => 'Kỹ năng';

  @override
  String get lumenStudioNewMemory => 'Ký ức mới';

  @override
  String get lumenStudioNewSkill => 'Kỹ năng mới';

  @override
  String get lumenStudioNoMemories => 'Chưa có ký ức nào. Thêm ngữ cảnh dùng lại cho các cuộc trò chuyện cụ thể.';

  @override
  String get lumenStudioNoSkills => 'Chưa có kỹ năng nào. Thêm hướng dẫn dùng lại cho các cuộc trò chuyện cụ thể.';

  @override
  String get lumenStudioEntryTitleLabel => 'Tiêu đề';

  @override
  String get lumenStudioEntryTitlePlaceholder => 'Tiêu đề ngắn gọn';

  @override
  String get lumenStudioEntryBodyLabel => 'Nội dung';

  @override
  String get lumenStudioEntryBodyPlaceholder => 'Nhập nội dung ký ức hoặc hướng dẫn kỹ năng...';

  @override
  String get lumenDreamingTitle => 'Dreaming';

  @override
  String get lumenDreamingSubtitle => 'Quét các bản ghi gần đây theo yêu cầu để gợi ý liên kết. Xem duyệt trước khi lưu.';

  @override
  String get lumenDreamingRunAction => 'Tìm liên kết';

  @override
  String get lumenDreamingNone => 'Hiện chưa có gợi ý liên kết mới.';

  @override
  String get lumenDismissAction => 'Bỏ qua';

  @override
  String get lumenGraphSearchPlaceholder => 'Tìm nút theo tiêu đề...';

  @override
  String lumenGraphReviewCount(int count) {
    return 'Rà soát ($count)';
  }

  @override
  String get lumenGraphEmpty => 'Thêm hoặc tạo bản ghi để khám phá đồ thị tri thức.';

  @override
  String lumenGraphReviewSummary(int count) {
    return 'Tìm thấy $count mục cần rà soát';
  }

  @override
  String lumenReviewQuickApply(int count) {
    return 'Áp dụng nhanh ($count)';
  }

  @override
  String get lumenGraphReviewEmpty => 'Không có gợi ý liên kết, trùng lặp hay bản ghi cô lập nào.';

  @override
  String get lumenReviewCompareAction => 'So sánh';

  @override
  String get lumenReviewCompareTitle => 'So sánh bản ghi trùng lặp';

  @override
  String get lumenReviewCompareHint => 'Sao chép các trường còn thiếu sang bản ghi đầu tiên. Bản gốc không bị xóa tự động.';

  @override
  String get lumenReviewCopyMissingAction => 'Sao chép trường thiếu';

  @override
  String get lumenInsightsUsageTab => 'Sử dụng';

  @override
  String get lumenInsightsAuditTab => 'Kiểm toán';

  @override
  String get lumenInsightsRetentionTab => 'Lưu trữ';

  @override
  String get lumenInsightsMonthlySpend => 'Chi tiêu tháng hiện tại';

  @override
  String lumenBudgetAlertLabel(String amount, String currency) {
    return 'Ngưỡng cảnh báo tháng: $amount $currency';
  }

  @override
  String get lumenInsightsNoUsage => 'Chưa ghi nhận lượt gọi mô hình AI nào.';

  @override
  String get lumenInsightsNoAudit => 'Chưa ghi nhận sự kiện kiểm toán nào.';

  @override
  String get lumenRetentionTitle => 'Thời hạn lưu nhật ký';

  @override
  String lumenRetentionDescription(int days) {
    return 'Giữ nhật ký vận hành đã che khóa trong $days ngày trước khi dọn.';
  }

  @override
  String get lumenRetentionPruneAction => 'Dọn nhật ký cũ';

  @override
  String lumenRetentionPruned(int count) {
    return 'Đã dọn $count dòng nhật ký hết hạn.';
  }

  @override
  String get lumenLogsSearchPlaceholder => 'Tìm trong nhật ký...';

  @override
  String get lumenLogsCopied => 'Đã sao chép nhật ký đã che khóa dạng JSONL.';

  @override
  String get lumenLogsClearAction => 'Xóa hết';

  @override
  String get lumenLogsEmpty => 'Chưa có nhật ký vận hành nào.';

  @override
  String get lumenGuideWelcomeTitle => 'Chào mừng đến với Lumen';

  @override
  String get lumenGuideWelcomeBody => 'Tạo bản ghi có cấu trúc cục bộ, liên kết bằng [[wikilinks]] và Rà soát đồ thị, hỏi đáp theo phạm vi và giữ toàn quyền kiểm soát khóa AI trong chuỗi khóa hệ thống.';

  @override
  String get lumenGuideConfigureModels => 'Cấu hình mô hình & khóa AI';

  @override
  String get lumenChangelogTitle => 'Nhật ký thay đổi';

  @override
  String get lumenSettingsKeysSection => 'Khóa nhà cung cấp AI (chuỗi khóa hệ thống)';

  @override
  String lumenKeyStatusActive(String label) {
    return 'Khóa đang dùng: $label';
  }

  @override
  String get lumenKeyStatusNotSet => 'Chưa chọn khóa';

  @override
  String get lumenAddKeyAction => 'Thêm khóa';

  @override
  String lumenAddKeyTitle(String provider) {
    return 'Thêm khóa $provider';
  }

  @override
  String get lumenKeychainNotice => 'Lưu hoàn toàn trong chuỗi khóa hệ thống. Không bao giờ xuất ra tệp, nhật ký hay giao diện.';

  @override
  String get lumenKeyNameLabel => 'Tên khóa';

  @override
  String get lumenKeyNamePlaceholder => 'Mặc định, Công việc, Học tập...';

  @override
  String get lumenKeySecretLabel => 'Khóa API';

  @override
  String get lumenKeySecretPlaceholder => 'Dán khóa API của nhà cung cấp';

  @override
  String get lumenSettingsLocalModelsSection => 'Mô hình cục bộ (chỉ loopback & mạng nội bộ)';

  @override
  String get lumenProbeAction => 'Kiểm tra';

  @override
  String lumenLocalRunning(int count) {
    return 'Đang chạy · phát hiện $count mô hình';
  }

  @override
  String get lumenLocalOffline => 'Ngoại tuyến hoặc không thể kết nối';

  @override
  String get lumenSettingsRetrievalSection => 'Truy xuất & kiểm chuẩn';

  @override
  String get lumenRunBenchmarkAction => 'Chạy kiểm chuẩn EN/VI';

  @override
  String get lumenSettingsChatBudgetSection => 'Trò chuyện, ngân sách & sao lưu mã hóa';

  @override
  String get lumenResumeLastChat => 'Tự động mở lại cuộc trò chuyện gần nhất';

  @override
  String get lumenLearningModeLabel => 'Tự động học từ trò chuyện';

  @override
  String get lumenMonthlyBudgetLabel => 'Cảnh báo chi tiêu hàng tháng';

  @override
  String get lumenBudgetSaved => 'Đã lưu ngưỡng ngân sách.';

  @override
  String get lumenEncryptedBackupTitle => 'Sao lưu mã hóa';

  @override
  String get lumenEncryptedBackupNotice => 'Mã hóa AES-256-GCM bằng cụm mật khẩu của bạn (tối thiểu 12 ký tự). Không bao giờ lưu cụm mật khẩu.';

  @override
  String get lumenPassphraseLabel => 'Cụm mật khẩu';

  @override
  String get lumenPassphrasePlaceholder => 'Ít nhất 12 ký tự';

  @override
  String get lumenRestoreEnvelopeLabel => 'Gói sao lưu (để khôi phục)';

  @override
  String get lumenRestoreEnvelopePlaceholder => 'Dán gói JSON .lumenbak đã mã hóa...';

  @override
  String get lumenBackupCopiedNotice => 'Đã sao chép gói sao lưu mã hóa vào bộ nhớ tạm.';

  @override
  String get lumenCreateBackupAction => 'Tạo sao lưu';

  @override
  String get lumenRestoreBackupAction => 'Khôi phục';

  @override
  String lumenCompareValues(String left, String right) {
    return '\"$left\" so với \"$right\"';
  }

  @override
  String lumenAnalyzeNumericStats(String min, String avg, String max) {
    return 'nhỏ nhất $min · TB $avg · lớn nhất $max';
  }

  @override
  String lumenBenchmarkResultLine(String mode, int hit, String mrr, int cases) {
    return '$mode: trúng $hit% · MRR $mrr ($cases mẫu)';
  }

  @override
  String lumenUsageSummary(String amount, String currency, int tokens) {
    return '\$$amount $currency · $tokens token';
  }

  @override
  String lumenUsageEntryStats(int tokens, String amount) {
    return '$tokens token · \$$amount';
  }

  @override
  String lumenLocalProviderLabel(String name) {
    return '$name (cục bộ)';
  }

  @override
  String get lumenNewConversationTitle => 'Cuộc trò chuyện mới';

  @override
  String get lumenKeySlotsDamagedNotice => 'Dữ liệu vị trí khóa trong keychain hệ thống bị hỏng. Các khóa đã lưu tạm bị tắt cho đến khi bạn đặt lại vị trí khóa.';

  @override
  String get lumenResetKeySlotsAction => 'Đặt lại vị trí khóa';

  @override
  String get shellSidebarResize => 'Đổi kích thước thanh bên';

  @override
  String get accountDeletionConfirmTitle => 'Xóa tài khoản của bạn?';

  @override
  String accountDeletionConfirmBody(String email) {
    return '$email và dữ liệu của tài khoản sẽ bị xóa vĩnh viễn. Không thể hoàn tác.';
  }

  @override
  String get accountDeletionBlockedTitle => 'Chưa thể xóa tài khoản của bạn';

  @override
  String get accountDeletionBlockedLastManager => 'Bạn là người quản lý cuối cùng của một không gian làm việc vẫn còn thành viên khác. Hãy chỉ định người quản lý khác trước.';

  @override
  String get accountDeletionBlockedPaidPlans => 'Một không gian làm việc của bạn vẫn còn gói trả phí đang hoạt động. Hãy hủy gói đó trước.';

  @override
  String get accountDeletionBlockedWeb => 'Hãy hoàn tất việc xóa tài khoản trên trang web.';

  @override
  String get accountDeletionOpenWeb => 'Mở trang web';

  @override
  String get accountDeletionFailed => 'Không thể xóa tài khoản. Vui lòng thử lại.';

  @override
  String get accountDeletionDone => 'Tài khoản của bạn đã được xóa.';
}
