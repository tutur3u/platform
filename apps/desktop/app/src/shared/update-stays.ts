/** Why the app did not restart for an update. Never what was open or written. */
export type Stay =
  | 'writing'
  | 'silent'
  | 'starting'
  | 'computer'
  | 'draft'
  | 'unsaved'
  | 'typing'
  | 'question'
  | 'open'
  | 'page'
  | 'window'
  | 'call'
  | 'sound'
  | 'used'
  | 'offer'
  | 'other';

const STAYED = {
  en: {
    writing: 'Mira is still writing. Try again when the answer is done.',
    silent: 'Mira isn’t responding. Quit the app, open it and try again.',
    starting: 'The app is still opening something. Try again in a moment.',
    computer: 'Mira is still using this Mac. Try again when that’s done.',
    draft: 'You have a message that isn’t sent. Send or clear it first.',
    unsaved: 'Something isn’t saved yet. Save it, then try again.',
    typing: 'You were still typing. Try again when you’re done.',
    question: 'A question is still open. Answer it first.',
    open: 'Settings or Search is open. Close it, then try again.',
    page: 'A website page is open in the app. Close it, then try again.',
    window: 'Another window is open. Close it, then try again.',
    call: 'You’re still in a call. Try again after it.',
    sound: 'Sound is still playing. Stop it, then try again.',
    other: 'The app can’t restart right now. Everything is still open.',
  },
  vi: {
    writing: 'Mira vẫn đang viết. Hãy thử lại khi câu trả lời hoàn tất.',
    silent: 'Mira không phản hồi. Hãy thoát, mở lại ứng dụng rồi thử lại.',
    starting: 'Ứng dụng vẫn đang mở một phần. Hãy thử lại sau giây lát.',
    computer: 'Mira vẫn đang dùng máy Mac này. Hãy thử lại khi xong.',
    draft: 'Bạn có tin nhắn chưa gửi. Hãy gửi hoặc xóa tin nhắn trước.',
    unsaved: 'Có nội dung chưa được lưu. Hãy lưu rồi thử lại.',
    typing: 'Bạn vẫn đang nhập. Hãy thử lại khi xong.',
    question: 'Một câu hỏi vẫn đang mở. Hãy trả lời trước.',
    open: 'Cài đặt hoặc Tìm kiếm đang mở. Hãy đóng lại rồi thử lại.',
    page: 'Một trang web đang mở trong ứng dụng. Hãy đóng lại rồi thử lại.',
    window: 'Một cửa sổ khác đang mở. Hãy đóng lại rồi thử lại.',
    call: 'Bạn vẫn đang trong cuộc gọi. Hãy thử lại sau cuộc gọi.',
    sound: 'Âm thanh vẫn đang phát. Hãy dừng lại rồi thử lại.',
    other: 'Chưa thể khởi động lại ứng dụng. Mọi thứ vẫn đang mở.',
  },
} satisfies Record<'en' | 'vi', Partial<Record<Stay, string>>>;
/** The real reason, and what helps. */
export function stayedText(why: Stay, isVi: boolean): string {
  const words: Partial<Record<Stay, string>> = STAYED[isVi ? 'vi' : 'en'];
  return words[why] ?? STAYED[isVi ? 'vi' : 'en'].other;
}
