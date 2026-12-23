import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import type { UpdateWorkspaceUserGroupSessionPayload } from '@tuturuuu/internal-api';
import {
  fetchSessionRelations,
  resolveTagIds,
  syncSessionRelations,
} from './session-schedule-data';
import type {
  SeriesRow,
  SessionRow,
  UntypedSchemaClient,
} from './session-schedule-types';

type Note = Pick<SessionRow, 'description' | 'description_json'>;
type Files = NonNullable<UpdateWorkspaceUserGroupSessionPayload['files']>;

/**
 * Sessions whose tags and files are read together. A session has at most 50 of each, and
 * the database answers with at most 1,000 rows without saying that it left some out.
 */
const READ_SIZE = 20;

const noteOf = ({ description, description_json }: Note): Note => ({
  description,
  description_json,
});

/** The editor saves an empty document when nothing is written. */
function hasContent(node: unknown): boolean {
  const { content, text, type } = (node ?? {}) as {
    content?: unknown[];
    text?: string;
    type?: string;
  };
  if (text !== undefined) return text.trim() !== '';
  if (content?.length) return content.some(hasContent);
  return !!type && !['doc', 'heading', 'paragraph'].includes(type);
}

const isEmptyNote = (note: Note) =>
  !note.description?.trim() && !hasContent(note.description_json);

function isSameNote(a: Note, b: Note) {
  if (isEmptyNote(a) || isEmptyNote(b)) return isEmptyNote(a) && isEmptyNote(b);
  const [textA, textB] = [a, b].map((note) =>
    (note.description ?? '').replace(/\s+/gu, ' ').trim()
  );
  if (textA !== textB) return false;
  // An older note is only text. The editor makes a document of it when it opens.
  if (!a.description_json || !b.description_json) return true;
  return isDeepStrictEqual(a.description_json, b.description_json);
}

/**
 * The notes after "this session and all after it". A note that staff did not change
 * stays with its session. A changed one also goes to the later sessions that had the
 * same note or none, never over a note of their own.
 */
export function planNotes({
  current,
  payload,
  series,
}: {
  current: SessionRow;
  payload: UpdateWorkspaceUserGroupSessionPayload;
  series: SeriesRow;
}) {
  const next: Note = {
    description:
      payload.description === undefined
        ? current.description
        : payload.description,
    description_json:
      payload.descriptionJson === undefined
        ? current.description_json
        : payload.descriptionJson,
  };
  const isChanged = !isSameNote(next, current);
  return {
    /** For the chosen session. */
    next,
    /** Nothing when a session keeps its note, so a colleague can save one meanwhile. */
    noteFor: (row: SessionRow): Partial<Note> =>
      row.id === current.id ||
      (isChanged && (isEmptyNote(row) || isSameNote(row, current)))
        ? next
        : {},
    /** For the sessions that the series creates. */
    seriesNote: isChanged ? next : noteOf(series),
  };
}

/** `after` against `before`, applied to what a session has of its own. */
function applyChange<T>(
  own: T[],
  before: T[],
  after: T[],
  keyOf: (item: T) => string
) {
  const has = (items: T[], item: T) =>
    items.some((other) => keyOf(other) === keyOf(item));
  const added = after.filter((item) => !has(before, item) && !has(own, item));
  const removed = before.filter((item) => !has(after, item));
  const kept = own.filter((item) => !has(removed, item));
  return added.length > 0 || kept.length < own.length
    ? [...kept, ...added]
    : undefined;
}

/**
 * Tags and files after "this session and all after it". The chosen session and new
 * ones get the full set. The others only get what staff added and lose what staff
 * removed, so their own tags and files stay.
 */
export async function syncChangedRelations({
  chosenId,
  currentId,
  existingIds,
  payload,
  privateDb,
  rows,
  wsId,
}: {
  chosenId: string | undefined;
  currentId: string;
  existingIds: Set<string>;
  payload: UpdateWorkspaceUserGroupSessionPayload;
  privateDb: UntypedSchemaClient;
  rows: SessionRow[];
  wsId: string;
}) {
  const ids = [...new Set([currentId, ...rows.map((row) => row.id)])];
  const relations = await Promise.all(
    Array.from({ length: Math.ceil(ids.length / READ_SIZE) }, (_, index) =>
      fetchSessionRelations(
        privateDb,
        wsId,
        ids.slice(index * READ_SIZE, (index + 1) * READ_SIZE)
      )
    )
  );
  const tagsBySession = new Map(
    relations.flatMap((part) => [...part.tagsBySession])
  );
  const filesBySession = new Map(
    relations.flatMap((part) => [...part.filesBySession])
  );
  const tagsOf = (id: string) =>
    (tagsBySession.get(id) ?? []).map((tag) => tag.id);
  const filesOf = (id: string): Files =>
    (filesBySession.get(id) ?? []).map(({ name, storagePath }) => ({
      name,
      storagePath,
    }));

  const oldTags = tagsOf(currentId);
  const oldFiles = filesOf(currentId);
  const tagIds =
    payload.tagIds === undefined && payload.tagNames === undefined
      ? oldTags
      : await resolveTagIds(privateDb, wsId, payload.tagIds, payload.tagNames);
  const files = payload.files ?? oldFiles;
  const sync = (row: SessionRow) =>
    syncSessionRelations(
      privateDb,
      wsId,
      row.id,
      row.id === chosenId || !existingIds.has(row.id)
        ? { files, tagIds }
        : {
            files: applyChange(filesOf(row.id), oldFiles, files, (file) =>
              file.storagePath.trim()
            ),
            tagIds: applyChange(tagsOf(row.id), oldTags, tagIds, (id) => id),
          }
    );

  // The chosen session comes last. If this stops halfway, the change is still there to
  // see when staff save again.
  const isChosen = (row: SessionRow) => row.id === chosenId;
  await Promise.all(rows.filter((row) => !isChosen(row)).map(sync));
  await Promise.all(rows.filter(isChosen).map(sync));
}
