/** Words that only the Graph page of the app has. The drawing brings its own. */
export const en = {
  loading: 'Reading your records',
  noRecords: 'No records yet',
  noRecordsHint: 'Once Lumen has records, they and their links show here.',
  again: 'Try again',
  text: 'Details',
  links: 'Links',
  noLinks: 'No links yet',
  missing: 'A record that is no longer there',
  mentions: 'mentions',
  close: 'Close details',
  edited: 'Edited {date}',
  offline: 'Lumen could not be started. Try again.',
  locked: 'Tuturuuu is locked.',
  workspace_deleted:
    'The project shown here no longer exists. Nothing else is shown in its place.',
  // The same words as in Chat.
  project_database_unavailable:
    'This project can’t be opened safely, and nothing in it was changed. Restore its complete folder from a backup, or use another project.',
  other_version: 'This version of Lumen does not fit the app yet.',
  busy: 'Lumen is busy. Try again in a moment.',
  timeout: 'Lumen took too long to answer. Try again.',
  not_found: 'This record is no longer there.',
  history_snapshot_missing: 'This record did not exist at that time.',
  linkAdded: 'added',
  linkRemoved: 'removed',
  failed: 'This could not be read. Try again.',
  imageSaved: 'Image saved',
  imageUnknown:
    'Tuturuuu was locked just then, so the image may or may not be there.',
  imageEnding: 'Not saved. The name has to end in .png.',
  imageDiskFull: 'Not saved. There isn’t enough free space.',
  imageNotSaved: 'The image could not be saved. Try again.',
} as const;

export type GraphWord = keyof typeof en;

export const vi: Record<GraphWord, string> = {
  loading: 'Đang đọc các bản ghi của bạn',
  noRecords: 'Chưa có bản ghi nào',
  noRecordsHint: 'Khi Lumen có bản ghi, chúng và các liên kết sẽ hiện ở đây.',
  again: 'Thử lại',
  text: 'Chi tiết',
  links: 'Liên kết',
  noLinks: 'Chưa có liên kết',
  missing: 'Một bản ghi không còn nữa',
  mentions: 'nhắc đến',
  close: 'Đóng chi tiết',
  edited: 'Sửa {date}',
  offline: 'Không thể khởi động Lumen. Hãy thử lại.',
  locked: 'Tuturuuu đang khóa.',
  workspace_deleted:
    'Dự án hiển thị ở đây không còn nữa. Không có dự án nào khác được hiển thị thay.',
  project_database_unavailable:
    'Không thể mở dự án này một cách an toàn, và không có gì trong đó bị thay đổi. Hãy khôi phục toàn bộ thư mục của dự án từ bản sao lưu, hoặc dùng một dự án khác.',
  other_version: 'Phiên bản Lumen này chưa phù hợp với ứng dụng.',
  busy: 'Lumen đang bận. Hãy thử lại sau giây lát.',
  timeout: 'Lumen trả lời quá lâu. Hãy thử lại.',
  not_found: 'Bản ghi này không còn nữa.',
  history_snapshot_missing: 'Bản ghi này chưa có vào lúc đó.',
  linkAdded: 'đã thêm',
  linkRemoved: 'đã bỏ',
  failed: 'Không thể đọc nội dung này. Hãy thử lại.',
  imageSaved: 'Đã lưu hình',
  imageUnknown: 'Tuturuuu vừa bị khóa, nên có thể hình đã hoặc chưa được lưu.',
  imageEnding: 'Chưa lưu. Tên tệp phải kết thúc bằng .png.',
  imageDiskFull: 'Chưa lưu. Không còn đủ dung lượng trống.',
  imageNotSaved: 'Không thể lưu hình. Hãy thử lại.',
};
