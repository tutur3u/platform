import type { enHomeConnected } from '../en/home-connected';

export const viHomeConnected = {
  homeHabitsDone: 'Đã xong {done}/{total}',
  homeHabitsNone: 'Không có thói quen nào để hiển thị ở đây.',
  homeMoreItems: 'Còn {count} mục nữa',
  homeNoMoreEvents: 'Hôm nay không còn sự kiện nào.',
} as const satisfies Record<keyof typeof enHomeConnected, string>;
