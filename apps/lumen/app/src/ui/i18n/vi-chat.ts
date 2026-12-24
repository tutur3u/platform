import type { enChat } from './en-chat';

export const viChat: Record<keyof typeof enChat, string> = {
  'error.chat_stale': 'Cuộc trò chuyện vừa thay đổi ở cửa sổ khác. Hãy xem lại rồi gửi lại.',
  'error.chat_studio_stale': 'Ghi nhớ hoặc kỹ năng của cuộc trò chuyện này đã thay đổi. Hãy xem lại rồi gửi lại.',
  'error.chat_model_changed': 'Một mô hình khác đã được chọn trước khi câu hỏi này được gửi, nên câu hỏi chưa được gửi. Hãy xem lại mô hình rồi thử lại.',
  'error.chat_model_none': 'Hiện không còn mô hình nào được chọn, nên câu hỏi này chưa được gửi. Hãy chọn mô hình rồi thử lại.',
  'error.chat_model_gone': 'Mô hình hiện không dùng được, nên câu hỏi này chưa được gửi. Hãy chọn mô hình rồi thử lại.',
  'error.chat_tag_gone': 'Chưa gửi: một bản ghi mà câu hỏi này nói tới đã bị xóa. Hãy sửa câu hỏi để hỏi mà không cần bản ghi đó.',
  'error.chat_tag_scope': 'Chưa gửi: cuộc trò chuyện này chỉ dùng những bản ghi khác nên bản ghi bạn chọn không đi cùng được. Hãy hỏi trong cuộc trò chuyện mới.',
  'error.chat_tag_organization': 'Chưa gửi: câu hỏi nhắc tới một tổ chức khác với bản ghi bạn chọn. Hãy bỏ tên tổ chức đó, hoặc hỏi về bản ghi khác.',
  'error.chat_tag_off': 'Chưa gửi: “Dùng trang phía sau cửa sổ nhỏ” đang tắt trong Cài đặt > Trò chuyện nên bản ghi không đi cùng được.',
  'error.chat_tag_room': 'Chưa gửi: những gì bạn chọn không vừa trong một câu hỏi với mô hình này. Hãy chọn ít bản ghi hơn hoặc đổi mô hình.',
  'error.chat_added': 'Câu hỏi cùng phần bạn thêm chưa có câu trả lời: khóa hoặc mô hình không dùng được, hoặc dữ liệu cần dùng đã bị sửa hay bị xóa. Hãy kiểm tra rồi thử lại.',
  'error.chat_added_organization': 'Câu hỏi nhắc tới một tổ chức khác với bản ghi bạn chọn nên chưa có câu trả lời. Hãy bỏ tên tổ chức đó, hoặc hỏi về bản ghi khác.',
  'error.chat_added_room': 'Những gì bạn chọn không vừa trong một câu hỏi với mô hình này nên chưa có câu trả lời. Hãy chọn ít bản ghi hơn hoặc đổi mô hình.',
  'artifact.maximize': 'Phóng to',
  'artifact.restore': 'Thu nhỏ lại (Esc)',
  'artifact.table': 'Bảng',
  'artifact.row': '1 dòng',
  'artifact.rows': '{n} dòng',
};
