/** Words that only the Memory page of the app has. The others are Lumen's own. */
export const en = {
  empty: 'No memories yet',
  emptyHint: 'What Lumen saves for you shows here.',
  waitingHint: 'Kept only if you say yes. This page cannot answer them yet.',
  usedOn: 'Chats use memories that match.',
  usedOff: 'Chats use only memories you pick.',
  on: 'On',
  off: 'Off',
} as const;

export type RememberedWord = keyof typeof en;

export const vi: Record<RememberedWord, string> = {
  empty: 'Chưa có ghi nhớ nào',
  emptyHint: 'Những gì Lumen lưu cho bạn sẽ hiện ở đây.',
  waitingHint: 'Chỉ được giữ nếu bạn đồng ý. Trang này chưa thể trả lời.',
  usedOn: 'Cuộc trò chuyện dùng các ghi nhớ phù hợp.',
  usedOff: 'Cuộc trò chuyện chỉ dùng các ghi nhớ bạn chọn.',
  on: 'Bật',
  off: 'Tắt',
};
