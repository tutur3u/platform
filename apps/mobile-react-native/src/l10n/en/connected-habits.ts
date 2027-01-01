export const enConnectedHabits = {
  habitsCheckDate:
    "Habits can't be loaded. Check that the date on this phone is right.",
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
  habitEntryGone: 'This entry or habit was deleted.',
  habitsEntryWaits: 'There is another entry for this day.',
  habitsDayTaken: 'That day already has an entry. Change that one instead.',
  habitsEntryChanged:
    'Not deleted. Another device changed this entry. Look at it, then try again.',
  habitsEntryChangedBody:
    'The server has an entry you have not seen. Nothing was saved yet. It says:',
  habitsMaybeLoggedTitle: 'Replace that day?',
  habitsMaybeLoggedBody:
    'This day may already have an entry that is too old to show here. Saving would replace it.',
  habitsMissingTitle: 'Add this entry?',
  habitsMissingBody:
    'The server has no such entry any more. It may have been deleted on another device. Nothing was saved yet.',
  habitsMissingAdd: 'Add',
  habitsEntryOnlyHere:
    'This phone could not keep a copy. Only this page has what you entered. Free up some space, then save again.',
  habitsUpTo: 'At most {count}',
  habitsUpToValues: 'At most {count} values',
  habitsUpToCharacters: 'At most {count} characters',
  habitsCheckMarked: 'Check the marked fields above.',
  habitsIconBook: 'Book',
  habitsIconCode: 'Code',
  habitsIconWater: 'Water',
  habitsIconDumbbell: 'Dumbbell',
  habitsIconFlame: 'Flame',
  habitsIconSteps: 'Footprints',
  habitsIconRepeat: 'Repeat',
  habitsIconHealth: 'Health',
  habitsIconSliders: 'Sliders',
  habitsIconSnowflake: 'Snowflake',
  habitChangedElsewhere: 'This habit was changed elsewhere.',
  habitChangedBody:
    'Someone changed this habit after you opened it. Nothing was saved yet. With yours, only what you changed is replaced. They changed:',
  habitsEditForEveryone: 'Changes apply to everyone in this workspace.',
  habitsSharedHabit:
    'Everyone in this workspace can see this habit, its entries and their notes, and can change or archive the habit.',
  habitsSharedList:
    'Shared habits: everyone in this workspace can see your entries and notes, and can change or archive these habits.',
  habitsMetricLocked: "Entries already use this, so it can't be changed.",
  habitsUnitChangeExistingEntries:
    'Numbers already logged stay the same and will show the new unit.',
  habitsOptionRenameExistingEntries:
    'Old entries with "{before}" will now show "{after}". For a different choice, add it at the end and keep "{before}".',
  habitsEntriesKept: 'habit entries that are not sent yet',
  habitsNotKept:
    'This phone could not save it. Free up some space or connect, then try again.',
  habitsWaitingCount:
    '{count, plural, =1{1 entry is saved on this phone, not sent yet} other{{count} entries are saved on this phone, not sent yet}}',
  habitsUndoWaitingCount:
    '{count, plural, =1{1 entry is taken back on this phone, not on the server yet} other{{count} entries are taken back on this phone, not on the server yet}}',
  habitsUndoWaiting: 'Taken back on this phone. The server may still have it.',
  habitsUndoChanged:
    'Not taken back. The entry on the server may have been changed since. Check that day, and undo it there if you still want to.',
  habitsWaitingUnknown: 'Habit',
  habitsWaitingChanged: 'This day may already have another entry.',
  habitsWaitingRefused: 'The server did not accept this entry.',
  habitsWaitingReview: 'Compare',
  habitsWaitingDeleteTitle: 'Delete this entry?',
  habitsWaitingDeleteBody:
    'It was not sent. It is deleted from this phone only, and cannot be restored.',
  habitsWaitingDeleteSentTitle: 'Delete it from the server too?',
  habitsWaitingDeleteSentBody:
    'This entry was sent, so the server may already have it. Then it is deleted there and on your other devices too, unless it was changed since. It cannot be restored.',
  habitsWaitingDeleteSent: 'Delete everywhere',
  habitsWaitingMissing:
    'Nothing was deleted. This entry no longer waits on this phone, and the server may have it. Check that day.',
  habitsUndoDismiss: 'Dismiss',
  habitsWaitingShow: 'Show',
  habitsWaitingHide: 'Hide',
  habitsArchivedTitle: 'Archived habits',
  habitsArchivedEmpty: 'No archived habits',
  habitsArchivedOn: 'Archived on {date}',
  habitsRestore: 'Restore',
  habitsRestoreNamed: 'Restore {name}',
  habitsRestoreForEveryone:
    'A restored habit comes back with its entries for everyone in this workspace.',
} as const;
