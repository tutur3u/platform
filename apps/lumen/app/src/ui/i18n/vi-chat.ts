import type { enChat } from './en-chat';

export const viChat: Record<keyof typeof enChat, string> = {
  'error.chat_stale': 'Cuộc trò chuyện vừa thay đổi ở cửa sổ khác. Hãy xem lại rồi gửi lại.',
  'error.chat_studio_stale': 'Ghi nhớ hoặc kỹ năng của cuộc trò chuyện này đã thay đổi. Hãy xem lại rồi gửi lại.',
  'error.chat_model_changed': 'Một mô hình khác đã được chọn trước khi câu hỏi này được gửi, nên câu hỏi chưa được gửi. Hãy xem lại mô hình rồi thử lại.',
  'error.chat_model_none': 'Hiện không còn mô hình nào được chọn, nên câu hỏi này chưa được gửi. Hãy chọn mô hình rồi thử lại.',
  'error.chat_model_gone': 'Mô hình hiện không dùng được, nên câu hỏi này chưa được gửi. Hãy chọn mô hình rồi thử lại.',
  'artifact.maximize': 'Phóng to',
  'artifact.restore': 'Thu nhỏ lại (Esc)',
  'artifact.table': 'Bảng',
  'artifact.row': '1 dòng',
  'artifact.rows': '{n} dòng',
};
