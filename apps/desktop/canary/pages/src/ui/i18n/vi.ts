import { vi as notesWords } from '../app/texts/notes';
import { vi as textWords } from '../app/texts/text';
import { vi as viApps } from '../app/texts/apps';
import { vi as viChatApp } from '../app/texts/chat';
import { vi as viCms } from '../app/texts/cms';
import { vi as viSearch } from '../app/texts/search';
import { vi as viForms } from '../app/texts/forms';
import { vi as viFrame } from '../app/texts/frame';
import { vi as viAiModels } from '../app/texts/models';
import { vi as viTools } from '../app/texts/tools';
import { vi as viDocs } from '../app/texts/docs';
import { vi as viOffice } from '../app/texts/office';
import { vi as viSheets } from '../app/texts/sheets';
import { vi as viSlides } from '../app/texts/slides';
import { vi as viWhiteboards } from '../app/texts/whiteboards';
import { vi as viShowcase } from '../app/texts/showcase';
import { vi as viLms } from '../app/texts/lms';
import { vi as viNotifications } from '../app/texts/notifications';
import { vi as viStorefront } from '../app/texts/storefront';
import { viCloudIndex } from './vi-cloud-index';
import { viNew } from './vi-new';
import { viRecord } from './vi-record';
import { viErase } from './vi-erase';
import { viGuidance } from './vi-guidance';
import { viNoticed } from './vi-noticed';
import { viFacts } from './vi-facts';
import { viRepeat } from './vi-repeat';
import { viEntry } from './vi-entry';
import { viValues } from './vi-values';
import { viExplorer } from './vi-explorer';
import { viImport } from './vi-import';
import { viMany } from './vi-many';
import { viResult } from './vi-result';
import { viWork } from './vi-work';
import { viShell } from './vi-shell';
import { viLooks } from './vi-looks';
import { viReview } from './vi-review';
import { viMind } from './vi-mind';
import { viSpaces } from './vi-spaces';
import { viAreas } from './vi-areas';
import { viDaily } from './vi-daily';
import { viDate } from './vi-date';
import { viFind } from './vi-find';
import { viImprove } from './vi-improve';
import { viHere } from './vi-here';
import { viChat } from './vi-chat';
import { viStudio } from './vi-studio';
import { viBuiltInSkills } from './vi-built-in-skills';
import { viActivity } from './vi-activity';
import { viLearning } from './vi-learning';
import { viAsks } from './vi-asks';
import { viChanges } from './vi-changes';
import { viConversation } from './vi-conversation';
import { viQuestions } from './vi-questions';
import { viReading } from './vi-reading';
import { viAgain } from './vi-again';
import { viFiles } from './vi-files';
import { viPreview } from './vi-preview';
import { viLiveTalk } from './vi-live-talk';
import { viDictation } from './vi-dictation';
import { viVoice } from './vi-voice';
import { viPopulate } from './vi-populate';
import { viResearch } from './vi-research';
import { viPlans } from './vi-plans';
import { viGraph } from './vi-graph';
import { viIdentity } from './vi-identity';
import { viProfile } from './vi-profile';
import { vi as viChoices } from '../app/texts/choices';
import { vi as viAppearance } from '../app/texts/appearance';
import { vi as viContacts } from '../app/texts/contacts';
import { vi as viContactsSettings } from '../app/texts/contacts-settings';
import { vi as viNotices } from '../app/texts/notices';
import { vi as viLabs } from '../app/texts/labs';
import { vi as viOwnHome } from '../app/texts/own-home';
import { vi as viStorage } from '../app/texts/storage';
import { vi as viWhatsNew } from '../app/texts/whats-new';
import { viAbout } from './vi-about';
import { viGuide } from './vi-guide';
import { viStart } from './vi-start';
import { viSamples } from './vi-samples';
import { viPacks } from './vi-packs';
import { viAudit } from './vi-audit';
import { viInsights } from './vi-insights';
import { viSettings } from './vi-settings';
import { viData } from './vi-data';
import { viPage } from './vi-page';
import { viWorkspace } from './vi-workspace';
import { viKeys } from './vi-keys';
import { viIcons } from './vi-icons';
import { viModels } from './vi-models';
import { viBenchmark } from './vi-benchmark';

import type { MessageKey } from './en';
import { viTransfer } from './vi-transfer';
import { viLogs } from './vi-logs';

export const vi: Record<MessageKey, string> = {
  ...notesWords,
  ...textWords,
  ...viApps,
  ...viChoices,
  ...viAppearance,
  ...viNotices,
  ...viNotifications,
  ...viStorage,
  ...viLabs,
  ...viOwnHome,
  ...viContacts,
  ...viContactsSettings,
  ...viWhatsNew,
  ...viAbout,
  ...viGuide,
  ...viStart,
  ...viSamples,
  ...viPacks,
  'changes.title': 'Có gì mới',
  'changes.installed': 'Đã cài đặt',
  'changes.earlier': 'Phiên bản trước',
  ...viAudit,
  ...viInsights,
  ...viSettings,
  ...viData,
  ...viPage,
  ...viWorkspace,
  ...viKeys,
  ...viIcons,
  ...viModels,
  ...viBenchmark,
  ...viChat,
  ...viReview,
  ...viAreas,
  ...viDaily,
  ...viDate,
  ...viFind,
  ...viImprove,
  ...viHere,
  ...viMind,
  ...viSpaces,
  ...viExplorer,
  ...viImport,
  ...viMany,
  ...viResult,
  ...viWork,
  ...viShell,
  ...viLooks,
  ...viStudio,
  ...viBuiltInSkills,
  ...viActivity,
  ...viLearning,
  ...viAsks,
  ...viChanges,
  ...viCloudIndex,
  ...viConversation,
  ...viQuestions,
  ...viReading,
  ...viAgain,
  ...viFiles,
  ...viPreview,
  ...viDictation,
  ...viVoice,
  ...viLiveTalk,
  ...viPopulate,
  ...viResearch,
  ...viPlans,
  ...viGraph,
  ...viIdentity,
  ...viProfile,
  ...viValues,
  ...viNew,
  ...viRecord,
  ...viErase,
  ...viGuidance,
  ...viNoticed,
  ...viFacts,
  ...viChatApp,
  ...viForms,
  ...viFrame,
  ...viCms,
  ...viSearch,
  ...viAiModels,
  ...viTools,
  ...viDocs,
  ...viOffice,
  ...viSheets,
  ...viSlides,
  ...viWhiteboards,
  ...viShowcase,
  ...viLms,
  ...viStorefront,
  ...viRepeat,
  ...viEntry,

  'app.loading': 'Đang tải',
  'app.retry': 'Thử lại',
  'app.reload': 'Tải lại',
  'app.pagesMissing':
    'Không mở được trang này. Có thể Lumen đã được cập nhật sau khi cửa sổ này mở. Hãy tải lại để tiếp tục.',
  'app.close': 'Đóng',
  'app.cancel': 'Hủy',
  'app.save': 'Lưu',
  'app.delete': 'Xóa',
  'app.confirmDelete': 'Xóa vĩnh viễn',
  'app.yes': 'Có',
  'app.no': 'Không',
  'nav.collections': 'Bộ dữ liệu',
  'nav.newDataset': 'Bộ dữ liệu mới',
  'nav.settings': 'Cài đặt',
  'collection.notes': 'Ghi chú',
  'collection.tasks': 'Công việc',
  'collection.contacts': 'Liên hệ',
  'collection.events': 'Sự kiện',
  'collection.transactions': 'Giao dịch',
  'records.count': '{n} bản ghi',
  'records.countOne': '1 bản ghi',
  'records.add': 'Thêm bản ghi',
  'records.edit': 'Sửa bản ghi',
  'records.search': 'Tìm bản ghi',
  'records.emptyTitle': 'Chưa có bản ghi nào',
  'records.emptyBody':
    'Hãy tự thêm một bản ghi hoặc để mô hình viết vài ví dụ.',
  'records.noMatch':
    'Không có bản ghi nào phù hợp. Hãy thử từ khác hoặc bỏ bớt bộ lọc.',
  'records.more': 'Xem thêm',
  'records.exportCsv': 'Xuất CSV',
  'records.exportJson': 'Xuất JSON',
  'records.deleteCollection': 'Xóa bộ dữ liệu',
  'records.deleteCollectionConfirm': 'Xóa bộ dữ liệu này cùng mọi bản ghi',
  'generate.button': 'Tạo bằng AI',
  'generate.title': 'Tạo bản ghi',
  'generate.provider': 'Nguồn mô hình',
  'generate.sample': 'Ví dụ có sẵn, không cần mô hình',
  'generate.model': 'Mô hình',
  'generate.modelPlaceholder': 'Tên mô hình',
  'generate.instruction': 'Bạn muốn tạo nội dung gì?',
  'generate.instructionPlaceholder':
    'Ví dụ: mười việc cần làm cho nhà thiết kế mới vào',
  'generate.count': 'Số lượng',
  'generate.countPlaceholder': 'Từ 1 đến 50',
  'generate.running': 'Đang viết bản ghi',
  'generate.done': 'Đã tạo {n} bản ghi.',
  'generate.skipped': 'Bỏ qua {n} bản ghi không khớp với các trường.',
  'dataset.title': 'Bộ dữ liệu mới',
  'dataset.name': 'Tên',
  'dataset.namePlaceholder': 'Ví dụ: Danh mục sản phẩm',
  'dataset.fields': 'Các trường',
  'dataset.fieldName': 'Tên trường',
  'dataset.fieldNamePlaceholder': 'Ví dụ: Giá',
  'dataset.fieldType': 'Kiểu',
  'dataset.options': 'Các lựa chọn, cách nhau bằng dấu phẩy',
  'dataset.optionsPlaceholder': 'nhỏ, vừa, lớn',
  'dataset.addField': 'Thêm trường',
  'dataset.removeField': 'Bỏ',
  'dataset.create': 'Tạo bộ dữ liệu',
  'type.text': 'Văn bản',
  'type.longtext': 'Văn bản dài',
  'type.number': 'Số',
  'type.boolean': 'Có / không',
  'type.date': 'Ngày',
  'type.choice': 'Lựa chọn',
  'field.title': 'Tiêu đề',
  'field.body': 'Nội dung',
  'field.tags': 'Thẻ',
  'field.details': 'Ghi chú',
  'field.priority': 'Mức ưu tiên',
  'field.due_date': 'Hạn',
  'field.done': 'Đã xong',
  'field.status': 'Trạng thái',
  'field.name': 'Họ tên',
  'field.email': 'Email',
  'field.phone': 'Điện thoại',
  'field.organisation': 'Tổ chức',
  'field.birthday': 'Sinh nhật',
  'field.note': 'Ghi chú',
  'input.text': 'Nhập văn bản',
  'input.number': 'Nhập số',
  'input.choice': 'Chọn một mục',
  'settings.title': 'Cài đặt',
  'keys.help':
    'Khóa được lưu trên máy này và chỉ gửi tới đúng nhà cung cấp của nó.',
  'keys.saved': 'Đã lưu',
  'keys.notSet': 'Chưa có',
  'keys.placeholder': 'Dán khóa API',
  'keys.replacePlaceholder': 'Dán khóa mới để thay thế',
  'keys.remove': 'Gỡ',
  'keys.removing': 'Chưa xóa xong',
  'keys.removalPending':
    'Đã xóa ở đây, nhưng không truy cập được chuỗi khóa của hệ thống. Khóa này sẽ không được dùng cho đến khi Lumen xóa được nó ở đó. ' +
    'Nếu chuỗi khóa trên máy này không có bản sao của khóa, hãy chạy `bun run lumen keys` để xem mã lần xóa, rồi chạy `bun run lumen keys clear-pending <name> --removal <id> --yes-no-keychain-copy`.',
  'keys.inFile':
    'Khóa được giữ trong một tệp trên máy này. Các chương trình khác chạy bằng tài khoản của bạn có thể đọc tệp đó.',
  'keys.unavailable':
    'Không dùng được chuỗi khóa của hệ thống nên chưa lưu hay đọc khóa nào. Nếu chuỗi khóa đang bị khóa, hãy mở khóa rồi thử lại.',
  'keys.fileHint':
    'Hoặc lưu khóa của bạn vào một tệp trên máy này. Các chương trình khác chạy bằng tài khoản của bạn có thể đọc tệp đó. Khóa đã có trong chuỗi khóa vẫn ở đó, nhưng không được dùng khi đang dùng tệp.',
  'keys.useFile': 'Lưu khóa vào tệp',
  'keys.useKeychain': 'Dùng chuỗi khóa của hệ thống',
  'keys.useKeychainConfirm': 'Xóa tệp cùng các khóa trong đó',
  'settings.appearance': 'Giao diện',
  'settings.language': 'Ngôn ngữ',
  'settings.theme': 'Chế độ màu',
  'theme.system': 'Hệ thống',
  'theme.light': 'Sáng',
  'theme.dark': 'Tối',
  'settings.data': 'Dữ liệu của bạn',
  'settings.dataDir': 'Thư mục trên máy này',
  'settings.version': 'Phiên bản',
  'error.unauthorized':
    'Trang này không còn kết nối với Lumen. Hãy mở Lumen từ danh sách ứng dụng.',
  'error.offline':
    'Lumen không trả lời. Nếu Lumen đã đóng, hãy mở lại từ danh sách ứng dụng. Trang này sẽ tự kết nối lại.',
  'error.not_found': 'Mục này không còn nữa. Có thể nó đã bị xóa.',
  'error.invalid_record': 'Kiểm tra lại giá trị',
  'error.invalid_name': 'Nhập tên.',
  'error.invalid_fields': 'Kiểm tra lại các trường',
  'error.invalid_instruction': 'Hãy viết các bản ghi cần nói về điều gì.',
  'error.invalid_count': 'Chọn số từ 1 đến 50.',
  'error.unknown_provider':
    'Nguồn mô hình này không dùng được. Hãy chọn nguồn khác.',
  'error.key_change_running':
    'Một thay đổi khóa vẫn đang chạy: chuỗi khóa hệ thống chưa trả lời. Các thay đổi khóa khác phải chờ đến khi nó xong. Chưa có gì bị thay đổi.',
  'error.key_unavailable':
    'Không đọc được khóa kịp lúc. Chưa có gì được gửi đi. Hãy thử lại.',
  'error.key_generations_damaged':
    'Bản ghi các khóa lưu trong chuỗi khóa hệ thống (key-generations.json) bị hỏng, nên không khóa nào trong chuỗi khóa được dùng hay bị thay đổi. Các khóa trong tệp khóa không bị ảnh hưởng.',
  'error.data_folder_changed':
    'Thư mục dữ liệu đã bị thay thế hoặc bị xóa khi Lumen đang chạy, nên không khóa nào được đọc hay thay đổi. Hãy khởi động lại Lumen.',
  'error.generation_busy': 'Đang viết bản ghi. Hãy chờ đến khi xong.',
  'error.generation_empty':
    'Mô hình không trả về nội dung dùng được. Hãy thử lại hoặc chọn mô hình khác.',
  'error.model_output_limit':
    'Mô hình đã dùng hết câu trả lời cho phần suy nghĩ nên chưa làm xong và không có gì thay đổi. Hãy thử lại hoặc chọn mô hình khác.',
  'error.generation_failed':
    'Mô hình không làm xong được. Hãy thử lại hoặc chọn mô hình khác.',
  'error.limit_reached': 'Đã đạt giới hạn',
  'error.keychain_unavailable':
    'Không dùng được chuỗi khóa của hệ thống. Chưa lưu gì cả.',
  'error.key_not_saved':
    'Khóa CHƯA được lưu: chuỗi khóa của hệ thống không nhận khóa này. Khóa đã lưu trước đó (nếu có) được giữ lại; nếu chuỗi khóa đang bị khóa, khóa đó được dùng lại sau khi bạn mở khóa. Hãy thử lại.',
  'error.keychain_off':
    'Chuỗi khóa của hệ thống đang tắt (LUMEN_KEYCHAIN=off). Khóa chỉ được giữ trong tệp khóa.',
  'error.invalid_keychain_setting':
    'LUMEN_KEYCHAIN chỉ được là off, hoặc không đặt.',
  'error.invalid_key': 'Đây không giống một khóa API.',
  'error.insecure_key_file': 'Tệp khóa không an toàn để dùng',
  'error.key_removal_pending':
    'Khóa này vẫn đang được xóa. Hãy mở khóa chuỗi khóa của hệ thống rồi thử lại. ' +
    'Nếu chuỗi khóa trên máy này không có bản sao của khóa, hãy chạy `bun run lumen keys` để xem mã lần xóa, rồi chạy `bun run lumen keys clear-pending <name> --removal <id> --yes-no-keychain-copy`.',
  'error.removal_changed':
    'Lần xóa đó không còn là lần đang chờ cho khóa này. Chưa thay đổi gì.',
  'error.removal_in_other_folder':
    'Lần xóa khóa này bắt đầu khi thư mục dữ liệu còn ở vị trí khác, nên không được hoàn tất từ đây. Hãy kết thúc lần xóa cho thư mục này như `bun run lumen keys` hướng dẫn; việc đó chỉ thay đổi các tệp của thư mục này. Chuỗi khóa chưa bị thay đổi.',
  'error.key_missing':
    'Trước tiên, hãy thêm khóa cho nhà cung cấp này trong Cài đặt → Mô hình.',
  'error.invalid_model':
    'Không dùng được tên mô hình này. Hãy kiểm tra chính tả.',
  'error.provider_auth':
    'Nhà cung cấp từ chối khóa của bạn. Hãy kiểm tra trong Cài đặt → Mô hình.',
  'error.provider_rate_limited':
    'Nhà cung cấp đang nhận quá nhiều yêu cầu từ bạn. Hãy chờ vài phút rồi thử lại.',
  'error.provider_model_not_found':
    'Nhà cung cấp không còn mô hình này. Hãy chọn mô hình khác trong Cài đặt → Mô hình.',
  'error.provider_rejected': 'Nhà cung cấp không chấp nhận yêu cầu',
  'error.provider_timeout': 'Nhà cung cấp trả lời quá lâu. Hãy thử lại.',
  'error.provider_error': 'Không kết nối được hoặc nhà cung cấp báo lỗi',
  'error.provider_filtered':
    'Bộ lọc an toàn của nhà cung cấp đã dừng câu trả lời này nên không có gì được lưu. Hãy thử diễn đạt khác hoặc chọn mô hình khác.',
  'error.provider_key_echoed':
    'Nhà cung cấp gửi lại khóa API của bạn nên không có gì được lưu.',
  'error.blocked_host': 'Lumen đã chặn kết nối tới một địa chỉ lạ.',
  'app.undo': 'Hoàn tác',
  'app.find': 'Tìm',
  'app.refresh': 'Làm mới',
  'nav.menu': 'Mở menu',
  'missing.page': 'Trang này không tồn tại',
  'missing.pageHint': 'Địa chỉ có thể bị gõ sai hoặc trang đã được chuyển đi.',
  'missing.home': 'Về Trang chủ',
  'missing.record': 'Bản ghi này không còn nữa',
  'missing.recordHint': 'Bản ghi đã bị xóa hoặc thuộc về dự án khác.',
  'missing.back': 'Về danh sách',
  'palette.open': 'Tìm hoặc chuyển đến',
  'palette.title': 'Tìm kiếm',
  'palette.placeholder': 'Tìm kiếm',
  'palette.what': 'Tìm mọi thứ trong Lumen',
  'palette.empty': 'Không tìm thấy.',
  'palette.actions': 'Bộ dữ liệu này',
  'palette.records': 'Bản ghi',
  'palette.chats': 'Cuộc trò chuyện',
  'palette.pages': 'Trang',
  'palette.workspaces': 'Thư viện',
  'palette.commands': 'Lệnh',
  'palette.all': 'Xem tất cả trong Khám phá',
  'palette.failed': 'Không tìm được trong bản ghi và cuộc trò chuyện.',
  'palette.dark': 'Chuyển sang giao diện tối',
  'palette.light': 'Chuyển sang giao diện sáng',
  'records.untitled': 'Chưa có tên',
  'records.editCell': 'Sửa {field}',
  'records.selectAll': 'Chọn tất cả bản ghi',
  'records.selectOne': 'Chọn bản ghi',
  'records.saved': 'Đã lưu',
  'records.created': 'Đã thêm bản ghi',
  'records.deleted': 'Đã xóa {n} bản ghi',
  'records.restored': 'Đã khôi phục {n} bản ghi',
  'records.duplicated': 'Đã nhân bản {n} bản ghi',
  'records.copied': 'Đã sao chép {n} bản ghi',
  'records.exported': 'Đã xuất {name}',
  'records.exportedSelection': 'Đã xuất {n} bản ghi',
  'records.tagged': 'Đã gắn thẻ {tag} cho {n} bản ghi',
  'records.taggedWith': 'Thẻ: {tag}',
  'records.clearTag': 'Bỏ lọc theo thẻ',
  'records.previous': 'Bản ghi trước',
  'records.next': 'Bản ghi sau',
  'records.actions': 'Thao tác với bản ghi',
  'records.more.actions': 'Thao tác khác',
  'records.copyAs': 'Sao chép dạng',
  'records.plainText': 'Chỉ văn bản',
  'records.duplicate': 'Nhân bản',
  'records.moreLikeThis': 'Tạo tương tự',
  'records.rewrite': 'Viết lại bằng AI',
  'records.convert': 'Chuyển hoặc sao chép',
  'records.export': 'Xuất',
  'selection.toolbar': 'Bản ghi đã chọn',
  'selection.count': 'Đã chọn {n}',
  'selection.copy': 'Sao chép',
  'selection.tag': 'Gắn thẻ',
  'selection.tagName': 'Tên thẻ',
  'selection.add': 'Thêm',
  'selection.more': 'Thêm nữa',
  'selection.clear': 'Bỏ chọn',
  'tasks.all': 'Tất cả',
  'tasks.open': 'Chưa xong',
  'tasks.overdue': 'Quá hạn',
  'tasks.done': 'Đã xong',
  'generate.review': 'Xem lại trước khi thêm',
  'generate.reviewCount': 'Đã tạo {n}',
  'generate.ready': '{n} bản ghi đang chờ xem lại',
  'generate.add': 'Thêm {n} bản ghi',
  'generate.again': 'Quay lại',
  'generate.view': 'Xem',
  'generate.export': 'Xuất',
  'generate.more': 'Tạo thêm',
  'generate.basedOn': 'Dựa trên',
  'rewrite.title': 'Viết lại bằng AI',
  'rewrite.from': 'Đang viết lại',
  'rewrite.instruction': 'Muốn thay đổi gì? (không bắt buộc)',
  'rewrite.placeholder':
    'Ví dụ: ngắn hơn, trang trọng hơn, thêm bước tiếp theo',
  'rewrite.apply': 'Áp dụng thay đổi',
  'models.choose': 'Chọn mô hình',
  'models.loading': 'Đang tìm mô hình',
  'models.search': 'Tìm hoặc nhập tên',
  'models.installed': 'Đã cài ({n})',
  'models.suggested': 'Gợi ý',
  'models.other': 'Khác',
  'models.use': 'Dùng "{name}"',
  'models.noneInstalled':
    'Chưa cài mô hình nào. Hãy tải một mô hình trước, ví dụ: ollama pull llama3.2',
  'models.typeName': 'Nhập tên mô hình.',
  'local.offline': '{name} chưa chạy',
  'local.error': '{name} có trả lời nhưng không đúng như mong đợi',
  'local.startWith': 'Khởi động bằng',
  'local.address': 'Đang kiểm tra {url}',
  'local.retry': 'Kiểm tra lại',
  'local.change': 'Đổi địa chỉ',
  'local.notRunning': 'Chưa chạy',
  'local.notAnswering': 'Không phản hồi',
  'local.saved': 'Đã lưu địa chỉ {name}',
  'local.savedRunning': 'Đã tìm thấy {name}, {n} mô hình',
  'local.savedRunningOne': 'Đã tìm thấy {name}, 1 mô hình',
  'ask.button': 'Hỏi',
  'ask.title': 'Hỏi về dữ liệu của bạn',
  'ask.aboutSelection': 'Đặt câu hỏi',
  'ask.scopeAll':
    'Câu trả lời dựa trên các bản ghi trong {name} và các bản ghi được liên kết.',
  'ask.scopeAllProfile':
    'Câu trả lời dựa trên các bản ghi trong {name}, các bản ghi được liên kết và Hồ sơ của tôi.',
  'ask.scopeBefore':
    'Nếu bạn chọn một bộ dữ liệu, câu trả lời cũng dùng các bản ghi được liên kết ở những bộ dữ liệu khác.',
  'ask.scopeOnly': 'Câu trả lời chỉ dựa trên các bản ghi trong {name}.',
  'ask.scopeBeforeOnly':
    'Nếu bạn chọn một bộ dữ liệu, câu trả lời chỉ dùng các bản ghi trong đó.',
  'ask.includeLinked': 'Dùng thêm bản ghi được liên kết',
  'ask.excludeLinked': 'Không dùng bản ghi được liên kết',
  'ask.scopeSent':
    'Những gì được dùng sẽ được gửi đến {provider}, kể cả các bản ghi được liên kết.',
  'ask.linkedUsed': 'Dùng cả bản ghi được liên kết',
  'ask.linkedSent': 'Gửi cả bản ghi được liên kết',
  'ask.linkedUsedProfile': 'Dùng cả bản ghi được liên kết và Hồ sơ của tôi',
  'ask.linkedSentProfile': 'Gửi cả bản ghi được liên kết và Hồ sơ của tôi',
  'ask.scopeSelection': 'Câu trả lời dựa trên {n} bản ghi đã chọn.',
  'ask.scopeSelectionProfile':
    'Câu trả lời dựa trên {n} bản ghi đã chọn và Hồ sơ của tôi.',
  'ask.empty':
    'Hỏi bất cứ điều gì về các bản ghi này: tóm tắt, còn thiếu gì, hoặc nên làm gì tiếp.',
  'ask.placeholder': 'Đặt câu hỏi',
  'ask.question': 'Câu hỏi',
  'ask.send': 'Gửi',
  'ask.sources': 'Nguồn',
  'ask.thinking': 'Đang suy nghĩ',
  'ask.noProvider': 'Để đặt câu hỏi, hãy chọn mô hình trong Cài đặt → Mô hình.',
  'convert.title': 'Chuyển hoặc sao chép {n} bản ghi',
  'convert.help':
    'Chọn nơi chuyển đến và trường nào điền vào từng trường ở đó. Dữ kiện đi cùng.',
  'convert.target': 'Bộ dữ liệu',
  'convert.mapping': 'Các trường',
  'convert.sourceFor': 'Nguồn cho {field}',
  'convert.move': 'Xóa chúng khỏi bộ dữ liệu này',
  'convert.written': 'Thêm vào {field}: {names}',
  'convert.links': 'Giữ thành liên kết: {names}',
  'convert.hidden': 'Vẫn giữ nhưng không hiện ở đó: {names}',
  'convert.moveHint':
    'Chúng rời khỏi {name}. Các liên kết đi theo, và bạn có thể hoàn tác.',
  'convert.unsaved':
    'Hãy lưu hoặc bỏ phần bạn đã nhập trong các bản ghi này trước.',
  'convert.runCopy': 'Sao chép {n} bản ghi',
  'convert.runMove': 'Chuyển {n} bản ghi',
  'convert.copied': 'Đã sao chép {n} bản ghi sang {name}',
  'convert.moved': 'Đã chuyển {n} bản ghi sang {name}',
  'convert.open': 'Mở',
  'import.title': 'Nhập',
  'import.help': 'Thêm bản ghi từ tệp CSV hoặc JSON.',
  'import.choose': 'Chọn tệp',
  'import.paste': 'Hoặc dán vào',
  'import.pastePlaceholder':
    'Các dòng từ tệp CSV có tên cột ở đầu, hoặc danh sách JSON',
  'import.next': 'Tiếp tục',
  'import.back': 'Quay lại',
  'import.found': '{n} dòng, {c} cột. Ghép mỗi trường với một cột.',
  'import.leaveEmpty': 'Để trống',
  'import.source': 'Nguồn',
  'import.sourceOne': 'Một nguồn cho tất cả',
  'import.sourcePlaceholder': 'Kho lưu trữ thành phố, tháng 3 năm 2026',
  'import.sourceHelp':
    'Các bản ghi này đến từ đâu. Nội dung này nằm trong mục Dữ kiện của từng bản ghi và có trong bản xuất toàn bộ, nhưng không có khi xuất riêng một bộ dữ liệu.',
  'import.sourceCut': '{n} nguồn dài hơn {most} ký tự và sẽ bị cắt bớt.',
  'import.ready': 'Sẽ thêm {n} bản ghi.',
  'import.skipped': 'Bỏ qua {n} dòng không có giá trị cho trường đầu tiên.',
  'import.over': 'Chỉ nhập được {max} dòng đầu. Bỏ qua {n} dòng còn lại.',
  'import.empty':
    '{field}: {n} giá trị không phù hợp và sẽ để trống, ví dụ “{value}”.',
  'import.changed':
    '{field}: {n} giá trị sẽ thay đổi, ví dụ “{value}” thành “{result}”.',
  'import.cut':
    '{field}: {n} đoạn văn bản dài hơn {max} ký tự và sẽ bị cắt bớt.',
  'import.unused': 'Không nhập vì chưa ghép với trường nào: {names}.',
  'import.run': 'Nhập {n} bản ghi',
  'import.runOne': 'Nhập 1 bản ghi',
  'import.done': 'Đã nhập {n} bản ghi',
  'import.doneOne': 'Đã nhập 1 bản ghi',
  'import.partial':
    'Đã thêm {n} bản ghi rồi dừng lại. Bấm nhập lại để thêm phần còn lại.',
  'import.unreadable':
    'Không đọc được nội dung này dưới dạng CSV hoặc JSON. Hãy kiểm tra dòng đầu có tên các cột không.',
  'dataset.help': 'Trường đầu tiên là tên của mỗi bản ghi.',
  'dataset.editTitle': 'Sửa bộ dữ liệu',
  'dataset.edit': 'Sửa các trường',
  'dataset.rename': 'Đổi tên',
  'dataset.saved': 'Đã lưu bộ dữ liệu',
  'dataset.created': 'Đã tạo {name}',
  'dataset.deleted': 'Đã xóa {name}',
  'dataset.deleteTitle': 'Xóa {name}?',
  'dataset.deleteBody': '{n} bản ghi của nó cũng bị xóa. Không thể hoàn tác.',
  'dataset.editNote':
    'Bỏ một trường sẽ ẩn các giá trị của nó. Chúng mất hẳn khi bản ghi được lưu lần sau.',
  'dataset.titlePlaceholder': 'Ví dụ: Tên',
  'keys.removed': 'Đã xóa khóa',
  'keys.savedToast': 'Đã lưu khóa',
  'keys.useKeychainBody':
    'Tệp khóa và các khóa trong đó sẽ bị xóa. Hãy đặt lại khóa sau đó.',
  'onboarding.title':
    'Ghi chú, tệp và những người bạn biết ở cùng một nơi, trên máy này',
  'onboarding.body':
    'Tự thêm bản ghi, đưa tệp vào, hoặc để mô hình viết vài ví dụ để thử.',
  'onboarding.templates': 'Hoặc bắt đầu từ một mẫu',
  'template.onboarding': 'Danh sách việc cho người mới',
  'template.contacts': 'Danh bạ',
  'template.research': 'Ghi chú nghiên cứu',
  'template.owner': 'Người phụ trách',
  'template.source': 'Nguồn',
  'template.summary': 'Tóm tắt',
  'error.clipboard':
    'Chưa sao chép được. Hãy thử lại, hoặc chọn văn bản rồi sao chép bằng bàn phím.',
  'error.cancelled': 'Đã hủy.',
  'error.invalid_base_url': 'Nhập địa chỉ như http://localhost:11434/v1.',
  'error.base_url_not_local':
    'Mô hình cục bộ phải ở trên máy này hoặc trong mạng nội bộ của bạn.',
  'error.local_unreachable':
    'Máy chủ mô hình cục bộ không trả lời. Hãy mở LM Studio hoặc Ollama, hoặc khởi động trong Cài đặt, Mô hình, rồi thử lại.',
  'error.cannot_answer':
    'Nguồn này không trả lời được câu hỏi. Hãy chọn mô hình khác.',
  'error.invalid_question': 'Câu hỏi quá dài. Hãy viết tối đa 2.000 ký tự.',
  'error.nothing_to_ask':
    'Chưa có bản ghi nào để hỏi. Hãy thêm vài bản ghi trước.',
  'error.invalid_examples': 'Hãy chọn tối đa năm bản ghi.',
  'error.cannot_edit_default':
    'Bộ dữ liệu có sẵn giữ nguyên các trường. Hãy tạo bộ dữ liệu mới để tự chọn các trường.',
  'error.invalid_request':
    'Lumen không dùng được yêu cầu này. Hãy tải lại trang rồi thử lại.',
  'type.relation': 'Liên kết bản ghi',
  'dataset.linksTo': 'Liên kết tới',
  'input.longtext': 'Viết ở đây. Gõ [[ để liên kết một bản ghi.',
  'links.title': 'Liên kết',
  'links.add': 'Liên kết',
  'links.remove': 'Gỡ {name}',
  'links.search': 'Tìm bản ghi',
  'links.none': 'Không tìm thấy bản ghi.',
  'links.suggestions': 'Bản ghi để liên kết',
  'links.outgoing': 'Liên kết tới ({n})',
  'links.backlinks': 'Được liên kết từ ({n})',
  'links.createNamed': 'Tạo "{name}"',
  'links.created': 'Đã tạo {name}',
  'links.open': 'Mở',
  'nav.logs': 'Nhật ký',
  'data.backUpNow': 'Sao lưu ngay',
  'data.backedUp': 'Đã sao lưu vào {name}',
  'data.backups': 'Bản sao lưu',
  'data.copiedPath': 'Đã sao chép đường dẫn',
  'data.copyPath': 'Sao chép đường dẫn',
  'data.dirHint':
    'Để lưu dữ liệu ở nơi khác, hãy khởi động Lumen với LUMEN_HOME là thư mục đó.',
  'data.everything': 'Toàn bộ dữ liệu',
  'data.everythingHint': 'Một tệp JSON, không có khóa và các gợi ý đang chờ.',
  'data.imported': 'Đã nhập {records} trong {collections}',
  'data.latestBackup': '{when} · {size} · giữ {n} bản',
  ...viTransfer,
  'data.collections': '{n} bộ dữ liệu',
  'data.collectionsOne': '1 bộ dữ liệu',
  'data.noBackups':
    'Chưa có. Lumen tạo một bản trước khi cập nhật nếu cách lưu dữ liệu thay đổi.',
  ...viLogs,
  'settings.comfortable': 'Thoải mái',
  'settings.compact': 'Gọn',
  'settings.days': '{n} ngày',
  'settings.defaultAsk': 'Hỏi',
  'settings.defaultGenerate': 'Tạo',
  'settings.defaults': 'Mô hình mặc định',
  'settings.defaultsHelp': 'Nguồn và mô hình mà Tạo và Hỏi dùng lúc đầu.',
  'settings.density': 'Mật độ',
  'settings.lastUsed': 'Dùng lần trước',
  'settings.privacy': 'Nhật ký và quyền riêng tư',
  'settings.retention': 'Giữ nhật ký trong',
  'settings.saved': 'Đã lưu cài đặt',
  'settings.shortcuts': 'Phím tắt',
  'settings.telemetryHint': 'Lumen không thu thập gì về cách bạn sử dụng.',
  'settings.sentHint':
    'Khi bạn đặt câu hỏi, mô hình bạn chọn nhận các bản ghi phù hợp cùng dữ kiện của chúng, kể cả dữ kiện trước đây. Câu hỏi về một thời điểm cũng gửi giá trị cũ của các trường đã thay đổi khi đó.',
  'settings.updates': 'Cập nhật',
  'settings.verbose': 'Nhật ký chi tiết của mô hình',
  'settings.verboseHint':
    'Ghi cả lời nhắc và câu trả lời của bạn, không có khóa.',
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
