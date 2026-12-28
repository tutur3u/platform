import type { tools as english } from './en-tools';

export const tools: Record<keyof typeof english, string> = {
  'updates.autoCheck': 'Tự động kiểm tra',
  'updates.available': '{n} thay đổi mới',
  'updates.cannotCheck':
    'Lumen không tìm được bản cập nhật ở đây. Hãy lấy phiên bản mới theo cách bạn đã cài.',
  'updates.standalone':
    'Chạy lệnh này trong cửa sổ dòng lệnh, sau đó khởi động lại Lumen.',
  'updates.channelHint': 'Phiên bản mới được lấy từ nhánh main trên GitHub.',
  'updates.check': 'Kiểm tra ngay',
  'updates.checked': 'Đã kiểm tra {when}',
  'updates.confirmBody':
    'Lumen sao lưu dữ liệu của bạn, cài bản cập nhật rồi khởi động lại. Trang này sẽ kết nối lại khi xong.',
  'updates.confirmTitle': 'Cài {n} thay đổi mới?',
  'updates.running': 'Đang cài. Lumen sẽ khởi động lại trong giây lát.',
  'updates.upToDate': 'Đã là bản mới nhất',
  'updates.notice': 'Có bản cập nhật Lumen',
  'updates.upgrade': 'Cập nhật',
  'shortcuts.everywhere': 'Ở mọi nơi',
  'shortcuts.records': 'Trong bộ dữ liệu',
  'shortcuts.sidebar': 'Hiện hoặc ẩn thanh bên',
  'shortcuts.chat': 'Mở Trò chuyện',
  'shortcuts.new': 'Tạo mới',
  'shortcuts.graphMove': 'Chuyển giữa các bản ghi',
  'shortcuts.graphOpen': 'Mở bản ghi',
  'shortcuts.graphView': 'Di chuyển khung nhìn',
  'shortcuts.graphZoom': 'Phóng to hoặc thu nhỏ',
  'shortcuts.graphAll': 'Hiện tất cả',
  'shortcuts.palette': 'Tìm kiếm',
  'shortcuts.search': 'Tìm bản ghi',
  'shortcuts.add': 'Thêm bản ghi',
  'shortcuts.generate': 'Tạo bản ghi',
  'shortcuts.move': 'Bản ghi sau hoặc trước',
  'shortcuts.edit': 'Sửa ô đang chọn',
  'shortcuts.close': 'Đóng bảng',
  'shortcuts.link': 'Liên kết bản ghi khi viết',
  'nav.desktopTasks': 'Công việc',
  'nav.desktopNotes': 'Ghi chú',
  'nav.desktopCalendar': 'Lịch',
  'nav.desktopFinance': 'Tài chính',
  'nav.desktopUpdates': 'Bản cập nhật Nightly',
  'nav.graph': 'Đồ thị',
  'graph.openData': 'Mở trong Khám phá',
  'graph.connections': 'Liên kết trong chế độ xem này',
  'graph.noConnections': 'Không có liên kết trong chế độ xem này',
  'graph.details': 'Chi tiết liên kết',
  'spaces.switch': 'Chuyển dự án',
  'spaces.workspace': 'Thư viện mới',
  'spaces.project': 'Dự án mới',
  'spaces.rename': 'Đổi tên',
  'spaces.renameItem': 'Đổi tên {name}',
  'spaces.local':
    'Mỗi dự án có dữ liệu, cuộc trò chuyện, ghi nhớ và khóa riêng trên máy này. Khi chuyển, dự án mở trong một khung nhìn mới. Hãy lưu bản nháp trước.',
  'spaces.name': 'Tên',
  'spaces.first': 'Dự án đầu tiên',
  'spaces.create': 'Tạo và mở',
  'spaces.find': 'Tìm',
  'spaces.findWhat': 'Tìm thư viện hoặc dự án',
  'spaces.empty': 'Không có dự án phù hợp',
  'error.workspace_invalid_name':
    'Hãy nhập tên tối đa 72 ký tự. Đừng ghi mật khẩu hay khóa.',
  'error.workspace_missing':
    'Không tìm thấy thư mục của dự án này. Nếu đã chuyển đi, hãy đưa thư mục về chỗ cũ.',
  'error.workspace_duplicate': 'Tên này đã được dùng ở đây. Hãy chọn tên khác.',
  'graph.title': 'Đồ thị',
  'graph.summary': '{nodes} bản ghi, {edges} liên kết',
  'graph.truncated': 'Đang hiện các bản ghi có nhiều liên kết nhất.',
  'graph.find': 'Tìm bản ghi',
  'graph.collection': 'Bộ dữ liệu',
  'graph.allCollections': 'Mọi bộ dữ liệu',
  'graph.linkedOnly': 'Chỉ bản ghi có liên kết',
  'graph.canvas':
    'Đồ thị gồm {nodes} bản ghi và {edges} liên kết. Kéo để di chuyển, cuộn để phóng to, Enter để mở bản ghi.',
  'graph.reset': 'Xem toàn bộ đồ thị',
  'graph.legend': 'Bộ dữ liệu',
  'graph.empty.noRecords': 'Chưa có bản ghi nào',
  'graph.empty.noRecordsHint':
    'Hãy thêm bản ghi trong Khám phá. Mỗi bản ghi hiện ở đây thành một điểm, có đường nối tới những bản ghi nó liên kết.',
  'graph.empty.collectionEmpty': 'Bộ dữ liệu này chưa có bản ghi',
  'graph.seeSuggested': 'Xem liên kết gợi ý',
  'graph.showAll': 'Hiện tất cả {n} bản ghi',
  'graph.suggestedEdge': 'Gợi ý · {words}',
  'graph.unlinked':
    'Chưa có liên kết nào được lưu. Để tạo liên kết, mở một bản ghi và chọn Liên kết bản ghi, hoặc gõ [[ trong văn bản.',
  'sidebar.search': 'Tìm kiếm',
  'sidebar.mode.expanded': 'Mở rộng',
  'sidebar.mode.collapsed': 'Thu gọn',
  'sidebar.mode.hover': 'Mở rộng khi di chuột',
  'sidebar.resize': 'Đổi kích thước thanh bên',
  'chat.threads': 'Cuộc trò chuyện',
  'chat.back': 'Quay lại',
  'chat.noThreadsYet': 'Chưa có cuộc trò chuyện nào',
  'generate.streaming': 'Đang viết bản ghi: {n}/{total}',
  'generate.streamedList': 'Các bản ghi đã nhận',
  'related.title': 'Bản ghi liên quan',
  'related.byMeaning': 'Gần nghĩa',
  'related.byWords': 'Có chung từ hoặc thẻ',
  'related.viaEmbedding': 'Gần nghĩa',
  'related.viaText': 'Có chung từ hoặc thẻ với bản ghi này',
  'import.unresolved':
    'Đã bỏ {n} liên kết vì không có bản ghi nào mang tiêu đề đó.',
  'ask.linkedSource': 'Được liên kết từ một bản ghi trong câu trả lời',
  'embeddings.off': 'Tắt',
  'embeddings.model': 'Mô hình embedding',
  'embeddings.status': 'Chỉ mục',
  'embeddings.count': 'Đã lập chỉ mục {n}/{total} bản ghi',
  'embeddings.indexNow': 'Lập chỉ mục',
  'embeddings.indexing': 'Đang lập chỉ mục',
  'embeddings.indexed': 'Đã lập chỉ mục {n} bản ghi',
  'embeddings.more': 'Lumen sẽ tự làm tiếp phần còn lại.',
  'embeddings.ready': 'Mọi bản ghi đều tìm được theo nghĩa',
  'embeddings.waiting': 'Sẽ tiếp tục sau câu trả lời trong trò chuyện',
  'embeddings.start': 'Chọn Lập chỉ mục để bắt đầu',
  'embeddings.retry': 'Lumen sẽ thử lại lúc {time}.',
  'error.embeddings_elsewhere':
    'Mô hình này không nằm trên máy này. Chọn Lập chỉ mục để gửi bản ghi đến đó.',
  'error.embeddings_not_ready': 'Chưa có bản ghi nào được lập chỉ mục.',
  'error.embeddings_busy': 'Đang lập chỉ mục bản ghi. Hãy thử lại khi xong.',
  'error.embeddings_off':
    'Hãy chọn mô hình tìm bản ghi liên quan trong Cài đặt trước.',
  'error.embeddings_model_required':
    'Hãy chọn mô hình tìm bản ghi liên quan trong Cài đặt trước.',
  'error.embeddings_unavailable':
    'Không kết nối được mô hình tìm bản ghi liên quan. Hãy khởi động Ollama hoặc LM Studio và kiểm tra mô hình đã được cài.',
  'error.embeddings_waiting':
    'Mô hình tìm bản ghi liên quan còn đợi câu trả lời trong trò chuyện hoàn tất. Hãy thử lại sau đó.',
  'error.embeddings_timeout':
    'Mô hình tìm bản ghi liên quan phản hồi quá lâu. Hãy thử lại hoặc chọn mô hình nhỏ hơn.',
  'error.embeddings_invalid_response':
    'Lumen không đọc được kết quả của mô hình này. Hãy chọn mô hình dành cho việc tìm bản ghi liên quan, như all-minilm hoặc nomic-embed-text.',
  'error.provider_non_streaming':
    'Mô hình này không thể cho xem bản ghi trong lúc viết. Hãy tắt “Xem lại trước khi thêm” rồi thử lại.',
  'error.import_same':
    'Một số bản ghi trong tệp này đã có sẵn. Hãy chọn lại tệp để quyết định cách xử lý.',
  'error.invalid_import':
    'Tệp này không được xuất từ Lumen. Hãy chọn tệp tạo bằng nút Xuất.',
  'error.invalid_setting':
    'Không dùng được giá trị này ở đây. Hãy chọn giá trị khác.',
  'error.request_too_large': 'Quá nhiều dữ liệu cùng lúc. Hãy thử tệp nhỏ hơn.',
  'error.logs_unavailable':
    'Hiện không đọc được nhật ký. Hãy thử lại sau giây lát.',
  'error.backup_unavailable':
    'Không tạo được bản sao lưu. Hãy kiểm tra ổ đĩa còn chỗ trống rồi thử lại.',
  'error.cannot_delete_default': 'Không thể xóa bộ dữ liệu có sẵn.',
  'error.upgrade_busy': 'Đang cài một bản cập nhật.',
  'error.upgrade_dirty':
    'Có tệp trong thư mục Lumen đã bị sửa nên không thể cập nhật. Chạy lumen upgrade trong cửa sổ dòng lệnh để xem đó là tệp nào.',
  'error.upgrade_failed':
    'Cập nhật thất bại nên Lumen giữ phiên bản bạn đang dùng. Cài đặt → Lịch sử cho biết lỗi ở đâu.',
  'error.generic':
    'Đã xảy ra lỗi. Hãy thử lại. Nếu vẫn lỗi, xem trong Cài đặt → Lịch sử.',
};
