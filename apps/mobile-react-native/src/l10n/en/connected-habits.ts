export const enConnectedHabits = {
  habitsNotEnabled: 'Habits are not turned on for this workspace',
  habitsProgressToday: '{total} of {target} today',
  habitsProgressWeek: '{total} of {target} this week',
  habitsDoneToday: 'Done today',
  habitsNotDoneToday: 'Not done today',
  habitsStreakDays:
    '{count, plural, =0{No streak yet} =1{1 day in a row} other{{count} days in a row}}',
  habitsStreakWeeks:
    '{count, plural, =0{No streak yet} =1{1 week in a row} other{{count} weeks in a row}}',
  habitsDays: '{count, plural, =1{1 day} other{{count} days}}',
  habitsWeeks: '{count, plural, =1{1 week} other{{count} weeks}}',
  habitsLatestOnly: 'Only the latest {count} entries are shown.',
  habitGone: 'This habit was archived or deleted.',
  connectedNotConfirmed:
    'Not confirmed. The server did not answer, so this may or may not be saved.',
  connectedGone: 'This is not there any more.',
  connectedUnknownMember: 'Unknown member',
} as const;
