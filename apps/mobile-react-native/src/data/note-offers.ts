export interface NoteOffers {
  /** Title, text and archiving of a note that is on the server. */
  readonly change: boolean;
  readonly remove: boolean;
}

/**
 * Changing or deleting an existing note is not offered yet. While one is off,
 * no button leads there and `NotesApi` sends no such request.
 */
export const noteOffers: NoteOffers = { change: false, remove: false };
