/** Words that only the Memory page of the app has. The others are Lumen's own. */
export const en = {
  empty: 'No memories yet',
  emptyHint: 'What Lumen saves for you shows here.',
  usedOn: 'Chats use memories that match.',
  usedOff: 'Chats use only memories you pick.',
  on: 'On',
  off: 'Off',
  edit: 'Edit',
  remove: 'Delete…',
  editHint: 'Chats that picked this memory have to pick it again after a change.',
  titleLabel: 'Title',
  titleHint: 'For example, how I take my coffee',
  noteHint: 'For example, black and without sugar',
  needsTitle: 'Give the memory a title.',
  needsNote: 'Write what Lumen should remember.',
  save: 'Save changes',
  cancel: 'Cancel',
  leave: 'You haven’t saved your changes.',
  keepWriting: 'Keep editing',
  discard: 'Discard changes',
  added: 'The memory was added.',
  saved: 'Your changes were saved.',
  removed: 'The memory was deleted.',
  undo: 'Undo',
  earlier: 'Kept before you edited this question',
  notShown: 'What Lumen learned here couldn’t be loaded.',
  tryAgain: 'Try again',
  gone: 'The record was deleted.',
  undone: 'The memory is back. Chats that picked it have to pick it again.',
  undoOver: 'This memory can’t be brought back any more.',
  busy: 'Another change is still running. Try again in a moment.',
  offline: 'Lumen isn’t ready, so nothing was changed. Try again in a moment.',
  other_version:
    'This page doesn’t work with this version of Lumen yet. Nothing was changed.',
  memory_changed:
    'This memory was changed elsewhere in the meantime. Nothing was overwritten. Copy your text, then open the memory again.',
  notRemoved:
    'This memory was changed elsewhere in the meantime, so it wasn’t deleted. Look at it again first.',
  not_found: 'This memory isn’t there any more.',
  answered: 'This was answered already. The list shows how it stands now.',
  learning_stale:
    'A record this needs was deleted or is outside its chat. Nothing was changed.',
  studio_full: 'There is no room for more memories. Delete one first.',
  studio_stale:
    'Something else was saved at the same moment, so nothing was changed. Try again.',
  invalid_request:
    'Lumen can’t save this text as it is. Shorten it and try again.',
  unknown:
    'It isn’t clear whether that worked. Look at the list before you try again.',
  notDone: 'That didn’t work, and nothing was changed. Try again.',
} as const;

export type RememberedWord = keyof typeof en;

export const vi: Record<RememberedWord, string> = {
  empty: 'Chưa có ghi nhớ nào',
  emptyHint: 'Những gì Lumen lưu cho bạn sẽ hiện ở đây.',
  usedOn: 'Cuộc trò chuyện dùng các ghi nhớ phù hợp.',
  usedOff: 'Cuộc trò chuyện chỉ dùng các ghi nhớ bạn chọn.',
  on: 'Bật',
  off: 'Tắt',
  edit: 'Sửa',
  remove: 'Xóa…',
  editHint:
    'Sau khi sửa, bạn cần chọn lại ghi nhớ này trong những cuộc trò chuyện đã chọn nó.',
  titleLabel: 'Tiêu đề',
  titleHint: 'Ví dụ: cách tôi uống cà phê',
  noteHint: 'Ví dụ: cà phê đen, không đường',
  needsTitle: 'Hãy đặt tiêu đề cho ghi nhớ.',
  needsNote: 'Hãy viết điều Lumen cần nhớ.',
  save: 'Lưu thay đổi',
  cancel: 'Hủy',
  leave: 'Bạn chưa lưu các thay đổi.',
  keepWriting: 'Tiếp tục sửa',
  discard: 'Bỏ thay đổi',
  added: 'Đã thêm ghi nhớ.',
  saved: 'Đã lưu thay đổi.',
  removed: 'Đã xóa ghi nhớ.',
  undo: 'Hoàn tác',
  earlier: 'Đã lưu trước khi bạn sửa câu hỏi này',
  notShown: 'Không tải được những gì Lumen đã học ở đây.',
  tryAgain: 'Thử lại',
  gone: 'Bản ghi đã bị xóa.',
  undone:
    'Đã khôi phục ghi nhớ. Bạn cần chọn lại ghi nhớ này trong những cuộc trò chuyện đã chọn nó.',
  undoOver: 'Không thể khôi phục ghi nhớ này nữa.',
  busy: 'Một thay đổi khác vẫn đang chạy. Hãy thử lại sau giây lát.',
  offline:
    'Lumen chưa sẵn sàng nên chưa có gì thay đổi. Hãy thử lại sau giây lát.',
  other_version:
    'Trang này chưa dùng được với phiên bản Lumen này. Chưa có gì thay đổi.',
  memory_changed:
    'Ghi nhớ này vừa được thay đổi ở nơi khác. Không có gì bị ghi đè. Hãy sao chép nội dung của bạn rồi mở lại ghi nhớ.',
  notRemoved:
    'Ghi nhớ này vừa được thay đổi ở nơi khác nên chưa bị xóa. Hãy xem lại trước.',
  not_found: 'Ghi nhớ này không còn nữa.',
  answered: 'Mục này đã được trả lời. Danh sách hiện trạng thái mới nhất.',
  learning_stale:
    'Một bản ghi cần cho mục này đã bị xóa hoặc nằm ngoài cuộc trò chuyện. Chưa có gì thay đổi.',
  studio_full: 'Không còn chỗ cho ghi nhớ mới. Hãy xóa bớt một ghi nhớ trước.',
  studio_stale:
    'Có nội dung khác được lưu cùng lúc nên chưa có gì thay đổi. Hãy thử lại.',
  invalid_request:
    'Lumen chưa thể lưu nội dung này. Hãy rút ngắn rồi thử lại.',
  unknown:
    'Chưa rõ thao tác đã thành công hay chưa. Hãy xem lại danh sách trước khi thử lại.',
  notDone: 'Chưa thực hiện được và chưa có gì thay đổi. Hãy thử lại.',
};

const CODES = [
  ...(['busy', 'offline', 'other_version', 'memory_changed'] as const),
  ...(['not_found', 'studio_full', 'studio_stale'] as const),
  ...(['answered', 'learning_stale'] as const),
  ...(['invalid_request', 'unknown'] as const),
];
/** The word for a change that did not work. */
export const wordFor = (code: string): RememberedWord =>
  CODES.find((known) => known === code) ?? 'notDone';
