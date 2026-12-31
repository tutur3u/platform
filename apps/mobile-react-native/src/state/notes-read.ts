import type { Note, NoteContent, NotesService } from '../data/notes-api';
import {
  parseStoredNote,
  plainTextToTipTapDoc,
} from '../features/notes/noteModel';
import type { DocumentStoredContent } from '../features/documents/editTypes';
import { isRecord } from '../logic/shared/json';

/**
 * The server has no route for one note, so this reads all of them. A note that
 * is archived between the two reads can be missing from both, so without
 * `expected` it reads once more.
 */
export async function readNotes(
  api: NotesService,
  workspaceId: string,
  signal: AbortSignal,
  expected: string | null = null
): Promise<readonly Note[]> {
  const notes = await readBoth(api, workspaceId, signal);
  return expected === null || notes.some(({ id }) => id === expected)
    ? notes
    : readBoth(api, workspaceId, signal);
}

async function readBoth(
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

/** The most characters the server takes in one text node. */
const LONGEST_TEXT = 10_000;

/** A long paragraph gets several text nodes and still reads as one. */
export function plainContent(body: string): NoteContent {
  const { content = [], ...doc } = plainTextToTipTapDoc(body);
  return {
    ...doc,
    content: content.map((block) => ({
      ...block,
      ...(block.content && {
        content: block.content.flatMap((node) =>
          pieces(node.text ?? '').map((text) => ({ ...node, text }))
        ),
      }),
    })),
  };
}

function pieces(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + LONGEST_TEXT, text.length);
    // A character outside the basic plane takes two places.
    if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) {
      end -= 1;
    }
    parts.push(text.slice(start, end));
    start = end;
  }
  return parts;
}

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
