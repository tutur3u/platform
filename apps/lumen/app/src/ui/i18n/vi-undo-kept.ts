import type { enUndoKept } from './en-undo-kept';

export const viUndoKept: Record<keyof typeof enUndoKept, string> = {
  'undoKept.since': 'Không có gì được hoàn tác. {title} đã được bổ sung thêm từ lúc lưu:',
  'undoKept.connected': 'Liên kết với {names}',
  'undoKept.mentioned': 'Được nhắc đến trong {names}',
  'undoKept.files': 'Đã đọc vào mục này: {names}',
  'undoKept.facts': 'Dữ kiện: {names}',
  'undoKept.changed': 'Đã thay đổi: {names}',
  'undoKept.more': '{n} mục nữa',
  'undoKept.back': 'Các giá trị đã lưu này vẫn có thể hoàn tác: {fields}',
  'undoKept.asItIs': 'Mục này giữ nguyên như hiện tại.',
  'undoKept.offer': 'Mục này và những gì đã bổ sung được giữ lại. Chỉ các giá trị đã lưu bị xóa trống.',
  'undoKept.others': 'Những gì đã bổ sung được giữ lại cùng với mục đó. Các thay đổi khác trên thẻ này được hoàn tác.',
  'undoKept.none': 'Hoàn tác sẽ xóa cả những phần đó, nên mục này được giữ lại. Bạn có thể mở mục này để sửa hoặc xóa.',
  'undoKept.take': 'Chỉ hoàn tác các giá trị này',
  'undoKept.takeRest': 'Hoàn tác phần còn lại',
  'undoKept.partly': 'Đã hoàn tác một phần',
  'undoKept.stays': 'Được giữ lại cùng những gì đã bổ sung: {names}',
  'error.memory_changed': 'Ghi nhớ này đã được sửa từ lúc lưu nên được giữ lại. Bạn có thể xóa trong mục Ghi nhớ.',
  'error.chat_change_added': 'Một mục mới trong đó đã được bổ sung thêm nên không có gì được hoàn tác. Hãy mở mục đó để sửa.',
};
