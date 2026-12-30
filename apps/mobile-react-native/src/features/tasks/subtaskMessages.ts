import type { Locale } from '../../l10n';

const en = {
  title: 'Subtasks',
  empty: 'No subtasks',
  newTitle: 'New subtask',
  add: 'Add subtask',
  saving: 'Saving. One moment.',
  unlinked: 'The task is on its board, but not a subtask here yet. {reason}',
  loadFailed: 'The subtasks could not be loaded. {reason}',
  attach: 'Attach existing task',
  detach: 'Detach subtask',
  error: 'Could not confirm the change. Refresh the task before trying again.',
};

export const subtaskMessages: Record<Locale, typeof en> = {
  en,
  vi: {
    title: 'Công việc con',
    empty: 'Chưa có công việc con',
    newTitle: 'Công việc con mới',
    add: 'Thêm công việc con',
    saving: 'Đang lưu. Chờ một chút.',
    unlinked:
      'Công việc đã có trên bảng nhưng chưa là công việc con ở đây. {reason}',
    loadFailed: 'Không tải được công việc con. {reason}',
    attach: 'Gắn công việc có sẵn',
    detach: 'Gỡ liên kết công việc con',
    error:
      'Không thể xác nhận thay đổi. Hãy tải lại công việc trước khi thử lại.',
  },
};
