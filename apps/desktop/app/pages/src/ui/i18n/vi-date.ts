import type { enDate } from './en-date';

export const viDate: Record<keyof typeof enDate, string> = {
  'date.hint': 'nn/tt/nnnn',
  'date.timeHint': 'gg:pp',
  'date.day': 'ngày',
  'date.time': 'giờ',
  'date.open': 'Mở lịch',
  'date.calendar': 'Lịch',
  'date.previousMonth': 'Tháng trước',
  'date.nextMonth': 'Tháng sau',
  'date.month': 'Tháng',
  'date.year': 'Năm',
  'date.wrong': 'Hãy viết ngày theo dạng ngày/tháng/năm, ví dụ 22/12/2026.',
  'date.wrongTime': 'Hãy viết giờ như 09:30.',
  'date.early': 'Hãy chọn từ {date} trở đi.',
  'date.late': 'Hãy chọn {date} hoặc sớm hơn.',
};
