import type { enApps } from '../en/apps';

export const viApps = {
  appsAddPin: 'Ghim thêm',
  appsCategoryWork: 'Công việc',
  appsCategoryMoney: 'Tài chính',
  appsCategoryCommunication: 'Liên lạc',
  appsCategoryLearning: 'Học tập',
  appsCategoryTools: 'Công cụ',
  appsPinnedSection: 'Đã ghim',
  appsRecentSection: 'Gần đây',
  appsPin: 'Ghim {app}',
  appsUnpin: 'Bỏ ghim {app}',
  appsCustomize: 'Tùy chỉnh ứng dụng',
  appsHiddenSection: 'Ứng dụng đã ẩn',
  appsHide: 'Ẩn ứng dụng',
  appsHideConfirmDescription:
    'Ứng dụng sẽ chuyển xuống dưới các ứng dụng đang hiện. Bạn có thể hiện lại bất cứ lúc nào.',
  appsHideConfirmTitle: 'Ẩn ứng dụng này?',
  appsHubAllApps: 'Tất cả ứng dụng',
  appsHubCalendarDescription:
    'Xem lịch làm việc, sự kiện sắp tới và các chế độ xem lịch.',
  appsHubChatDescription:
    'Tập trung trò chuyện nhóm, tin nhắn trực tiếp, tệp và chat AI tại một nơi.',
  appsHubCmsDescription:
    'Quản lý bộ sưu tập CMS, mục nội dung, hàng đợi và xuất bản.',
  appsHubCrmDescription:
    'Quản lý khách hàng, phản hồi, nhập dữ liệu và nhật ký tại một nơi.',
  appsHubDocumentsDescription:
    'Chỉnh sửa và chia sẻ tài liệu hoặc lưu ghi chú riêng tư.',
  appsHubDriveDescription:
    'Duyệt tệp, thư mục, tải lên và liên kết chia sẻ an toàn của workspace.',
  appsHubEducationDescription:
    'Quản lý khóa học, ngân hàng câu hỏi, flashcard và lượt làm bài.',
  appsHubEmpty: 'Không tìm thấy ứng dụng',
  appsHubFeatured: 'Nổi bật',
  appsHubFinanceDescription: 'Quản lý ví, danh mục, thẻ và lịch sử giao dịch.',
  appsHubHabitsDescription:
    'Theo dõi thói quen chung, chuỗi ngày và tiến độ lặp lại.',
  appsHubHeroSubtitle: 'Chọn một công cụ để mở.',
  appsHubHeroTitle: 'Công cụ không gian làm việc',
  appsHubInventoryDescription:
    'Quản lý sản phẩm, tồn kho, bán hàng và vận hành quầy tại một nơi.',
  appsHubMailDescription:
    'Đọc và gửi email, quản lý thư nháp và sắp xếp hộp thư đến.',
  appsHubMastermindDescription:
    'Trạng thái đội máy, quyết định, bản phát hành và mức sử dụng từ Mastermind.',
  appsHubMeetDescription: 'Lên lịch họp, xem lịch trình và theo dõi bản ghi.',
  appsHubNotesDescription: 'Ghi lại ý tưởng và liên kết với công việc.',
  appsHubNotificationsDescription:
    'Xem hộp thư thông báo, cảnh báo và các cập nhật đã lưu trữ.',
  appsHubOpenApp: 'Mở',
  appsHubQuickAccess: 'Truy cập nhanh',
  appsHubSearchResults: 'Kết quả tìm kiếm',
  appsHubSettingsDescription:
    'Điều chỉnh cài đặt ứng dụng, không gian làm việc và cá nhân.',
  appsHubTasksDescription:
    'Theo dõi việc được giao, bảng việc, ước lượng và kế hoạch portfolio.',
  appsHubTimerDescription:
    'Theo dõi phiên, xem thống kê và xử lý yêu cầu chấm công.',
  appsNoMatches: 'Không có ứng dụng phù hợp',
  appsPinSaveFailed: 'Không thể lưu ứng dụng đã ghim. Hãy thử lại.',
  appsReorder: 'Kéo để sắp xếp',
  appsShow: 'Hiện ứng dụng',
  appsShowBottomTab: 'Hiện Ứng dụng trên thanh điều hướng dưới',
  appsUnavailableWithCurrentAccess:
    'Không khả dụng với quyền truy cập hiện tại',
  habitsActivityLabel: 'Hoạt động',
  habitsLibraryLabel: 'Thư viện',
  habitsTodayLabel: 'Hôm nay',
  inventoryOverviewLabel: 'Tổng quan',
  taskSettingsDockLabel: 'Cài đặt',
  mastermindFleetAccessAppDescription:
    'Trạng thái đội máy, yêu cầu và liên kết chat',
  appsHubSlidesDescription: 'Soạn bài trình chiếu bằng Markdown và trình bày.',
  appsHubSheetsDescription: 'Tạo bảng tính với công thức và nhiều trang tính.',
  appsHubLumenDescription:
    'Dữ liệu có cấu trúc cục bộ, đồ thị tri thức và không gian nghiên cứu AI dùng khóa riêng',
} as const satisfies Record<keyof typeof enApps, string>;
