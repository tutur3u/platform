import type { Locale } from '../../l10n';

const en = {
  title: 'Subtasks',
  empty: 'No subtasks',
  attach: 'Attach existing task',
  detach: 'Detach subtask',
  error: 'Could not confirm the change. Refresh the task before trying again.',
};

export const subtaskMessages: Record<Locale, typeof en> = {
  en,
  vi: {
    title: 'Công việc con',
    empty: 'Chưa có công việc con',
    attach: 'Gắn công việc có sẵn',
    detach: 'Gỡ liên kết công việc con',
    error:
      'Không thể xác nhận thay đổi. Hãy tải lại công việc trước khi thử lại.',
  },
};
