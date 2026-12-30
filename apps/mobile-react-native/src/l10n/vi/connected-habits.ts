export const viConnectedHabits = {
  habitsNotEnabled: 'Không gian làm việc này chưa bật thói quen',
  habitsProgressToday: 'Hôm nay {total}/{target}',
  habitsProgressWeek: 'Tuần này {total}/{target}',
  habitsDoneToday: 'Hôm nay đã làm',
  habitsNotDoneToday: 'Hôm nay chưa làm',
  habitsStreakDays:
    '{count, plural, =0{Chưa có chuỗi} other{{count} ngày liên tiếp}}',
  habitsStreakWeeks:
    '{count, plural, =0{Chưa có chuỗi} other{{count} tuần liên tiếp}}',
  habitsStreakStartsToday: 'Chuỗi bắt đầu hôm nay',
  habitsStreakStartsWeek: 'Chuỗi bắt đầu tuần này',
  habitsDays: '{count, plural, other{{count} ngày}}',
  habitsWeeks: '{count, plural, other{{count} tuần}}',
  habitsLatestOnly: 'Chỉ hiển thị {count} lượt nhập gần nhất.',
  habitGone: 'Thói quen này đã được lưu trữ hoặc xóa.',
  connectedNotConfirmed:
    'Chưa xác nhận. Máy chủ không trả lời nên có thể đã lưu hoặc chưa.',
  connectedGone: 'Mục này không còn nữa.',
  connectedUnknownMember: 'Thành viên không rõ',
  habitEntryGone: 'Lượt nhập hoặc thói quen này đã bị xóa.',
  habitsEntryWaits: 'Ngày này đã có một lượt nhập khác.',
  habitsDayTaken: 'Ngày đó đã có lượt nhập. Hãy sửa lượt nhập đó.',
  habitsEntryChangedBody:
    'Máy chủ có một lượt nhập bạn chưa thấy. Chưa có gì được lưu. Nội dung hiện tại:',
  habitsMaybeLoggedTitle: 'Thay thế ngày đó?',
  habitsMaybeLoggedBody:
    'Ngày này có thể đã có lượt nhập quá cũ để hiển thị ở đây. Lưu sẽ thay thế lượt nhập đó.',
} as const;
