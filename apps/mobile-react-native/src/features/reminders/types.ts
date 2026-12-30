export type ReminderOffsetKey = '3d' | '1d' | '12h' | '3h' | '1h';

export const REMINDER_OFFSET_ORDER: readonly ReminderOffsetKey[] = [
  '3d',
  '1d',
  '12h',
  '3h',
  '1h',
];

export interface ReminderSettingsDraft {
  tasksEnabled: boolean;
  eventsEnabled: boolean;
  taskOffsets: readonly ReminderOffsetKey[];
  eventOffsets: readonly ReminderOffsetKey[];
}

export interface ReminderStatusInfo {
  notificationsEnabled: boolean | null;
  scheduledCount: number;
  /** Preformatted last-checked timestamp label from domain logic, or null if never checked. */
  lastCheckedLabel: string | null;
  /** Preformatted next-reminder timestamp label from domain logic, or null if none scheduled. */
  nextReminderLabel: string | null;
  isRefreshing: boolean;
  hasError: boolean;
}
