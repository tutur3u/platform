import type {
  MeetAiCreditSource,
  MeetAiSettingsResponse,
  MeetAiSettingsUpdate,
  MeetAiTaskClass,
} from '@tuturuuu/internal-api';

export {
  readMeetAiSettings,
  updateMeetAiSettings,
} from '@tuturuuu/internal-api/meet-call';

export type MeetAiSettings = MeetAiSettingsResponse;
export type MeetAiSettingsPatch = MeetAiSettingsUpdate;
export type MeetAiTask = MeetAiTaskClass;
export type { MeetAiCreditSource };

const TASKS = [
  'chat',
  'summary',
  'transcription_notes',
] as const satisfies readonly MeetAiTask[];
type MissingTask = Exclude<MeetAiTask, (typeof TASKS)[number]>;

/**
 * The tasks the panel lists, in display order. Kept here rather than read
 * from the package at runtime so tests that mock `@tuturuuu/internal-api`
 * still load; the type fails to compile if a task is missing.
 */
export const MEET_AI_TASKS: readonly MeetAiTask[] &
  ([MissingTask] extends [never] ? unknown : never) = TASKS;

export const meetAiSettingsKey = (meetingId: string) =>
  ['meet-ai-settings', meetingId] as const;
