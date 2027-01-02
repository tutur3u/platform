export const enConnectedNotes = {
  noteGone: 'This note was deleted.',
  noteBlank: 'This note is empty.',
  noteLockedBody:
    "This app can't unlock notes yet. Open it on the web or on the phone that locked it.",
  noteUnreadable: "This note can't be shown here. Open it on the web.",
  noteNotShown: 'Not shown in this app',
  noteImage: 'Image, not shown in this app',
  noteVideo: 'Video, not shown in this app',
  noteItemDone: 'Done',
  noteItemStarted: 'Started',
  noteItemOpen: 'Not done',
  noteLinkFailed: "This link couldn't be opened.",
  noteLinked: 'Linked note',
  noteUnknownName: 'Unknown',
  noteImageNamed: 'Image, not shown in this app: {alt}',
  noteChanged: 'This note was changed elsewhere.',
  noteTextFormatted:
    "The text has formatting this app can't change yet. You can change the title.",
  noteTextKept: 'note text that is not saved',
  noteWaiting: 'Notes has unsaved text in {workspaces}.',
  noteUnsaved: 'This text has not been confirmed as saved.',
  noteSaveAsNew: 'Save as new note',
  noteClashChanged:
    'This note was changed elsewhere after you opened it. Nothing was replaced. Save yours as a new note? Both are kept.',
  noteClashLocked:
    "This note was locked elsewhere after you opened it. Save yours as a new note? It won't be locked.",
  noteClashDeleted:
    'This note was deleted elsewhere after you opened it. Save yours as a new note?',
  noteMissingTitle: 'Not found',
  noteClashMissing:
    'Your new note is not on the server. It may not have arrived, or it was deleted since. Save it as a new note?',
  noteSavedTitle: 'Already saved',
  noteClashSaved:
    'This note is already saved with another title or text. Save yours as a new note? Both are kept.',
  noteTitleChanged:
    'Not saved. The title was changed elsewhere to "{title}". Save again to use yours.',
  noteLockedElsewhere: 'Not saved. This note was locked elsewhere.',
  noteNotDeleted: 'Not deleted. {reason}',
  noteCheckFirst: 'This note was changed elsewhere, so look at it first.',
  noteDeleteUnconfirmed:
    'Not confirmed. The server did not answer, so this note may or may not be deleted.',
} as const;
