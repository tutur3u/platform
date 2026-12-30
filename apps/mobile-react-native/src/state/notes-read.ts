import type { Note, NoteContent, NotesService } from '../data/notes-api';
import {
  parseStoredNote,
  plainTextToTipTapDoc,
} from '../features/notes/noteModel';
import type { DocumentStoredContent } from '../features/documents/editTypes';
import { isRecord } from '../logic/shared/json';

/** The server has no route for one note, so this reads all of them. */
export async function readNotes(
  api: NotesService,
  workspaceId: string,
  signal: AbortSignal
): Promise<readonly Note[]> {
  const [inbox, archive] = await Promise.all([
    api.list(workspaceId, false, signal),
    api.list(workspaceId, true, signal),
  ]);
  return newestOfEach([...inbox, ...archive]);
}

/** A note archived between two reads is in both lists. */
export function newestOfEach(notes: readonly Note[]): readonly Note[] {
  const newest = new Map<string, Note>();
  for (const note of notes) {
    const other = newest.get(note.id);
    if (!other || changedAt(note) > changedAt(other)) newest.set(note.id, note);
  }
  return [...newest.values()].sort((a, b) => changedAt(b) - changedAt(a));
}

const changedAt = ({ updatedAt }: Note) => Date.parse(updatedAt) || 0;

/** The text of a note without formatting; null when there is more to it. */
export function plainBodyOf({ content }: Note): string | null {
  if (!content) return null;
  const { hasFormatting, plainText } = parseStoredNote(
    withoutUnset(content) as DocumentStoredContent
  );
  return hasFormatting ? null : plainText;
}

/** The web editor writes a paragraph's alignment as null when none is set. */
function withoutUnset(content: NoteContent): NoteContent {
  if (!Array.isArray(content.content)) return content;
  return {
    ...content,
    content: content.content.map((block: unknown) => {
      if (!isRecord(block) || !isRecord(block.attrs)) return block;
      const { attrs, ...rest } = block;
      return block.type === 'paragraph' &&
        Object.values(attrs).every((value) => value === null)
        ? rest
        : block;
    }),
  };
}

export const plainContent = (body: string): NoteContent => ({
  ...plainTextToTipTapDoc(body),
});

/** True where a person would see the same in both. */
export function sameNote(a: Note, b: Note): boolean {
  if (a.locked || b.locked) return a.locked === b.locked;
  // What cannot be read cannot be compared either.
  if (!a.content || !b.content) return a.updatedAt === b.updatedAt;
  return a.title === b.title && sameContent(a, b);
}

/** The server may order a document's keys in its own way. */
export function sameContent(a: Note, b: Note): boolean {
  if (JSON.stringify(a.content) === JSON.stringify(b.content)) return true;
  const body = plainBodyOf(a);
  return body !== null && body === plainBodyOf(b);
}
