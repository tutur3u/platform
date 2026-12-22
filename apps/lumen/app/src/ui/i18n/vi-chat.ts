import type { enChat } from './en-chat';

export const viChat: Record<keyof typeof enChat, string> = {
  'error.chat_stale': 'Tin nhắn hoặc phạm vi bản ghi đã thay đổi. Hãy xem lại cuộc trò chuyện trước khi gửi lại.',
  'error.chat_studio_stale': 'Lựa chọn trong Studio đã thay đổi. Hãy xem lại các mục bộ nhớ và kỹ năng đã chọn trước khi gửi lại.',
};
