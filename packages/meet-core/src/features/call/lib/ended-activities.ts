/**
 * The recap's activity list, built only from data the viewer's
 * access-checked routes returned. Sources the viewer may not read arrive
 * empty and simply contribute nothing.
 */
export type EndedActivity =
  | { kind: 'document'; key: string; documentId: string }
  | { kind: 'whiteboard'; key: string; boardId: string; title: string }
  | {
      kind: 'recording';
      key: string;
      sessionId: string;
      startedAt: string;
      status: 'ready' | 'processing';
      minutes: number | null;
    };

interface RecordingInput {
  sessionId: string;
  startedAt: string;
  endedAt?: string;
  status: string;
}

function minutesBetween(start: string, end?: string) {
  if (!end) return null;
  const span = Date.parse(end) - Date.parse(start);
  return Number.isFinite(span) && span > 0
    ? Math.max(1, Math.round(span / 60_000))
    : null;
}

export function endedActivities({
  documentId,
  boards,
  recordings,
}: {
  documentId: string | null;
  boards: ReadonlyArray<{ boardId: string; title: string }>;
  recordings: readonly RecordingInput[];
}): EndedActivity[] {
  const items: EndedActivity[] = [];
  if (documentId)
    items.push({ kind: 'document', key: `document:${documentId}`, documentId });
  const seenBoards = new Set<string>();
  for (const board of boards) {
    if (seenBoards.has(board.boardId)) continue;
    seenBoards.add(board.boardId);
    items.push({
      kind: 'whiteboard',
      key: `whiteboard:${board.boardId}`,
      boardId: board.boardId,
      title: board.title,
    });
  }
  const seenRecordings = new Set<string>();
  // Oldest first, matching the order the meeting produced them; failed
  // recordings have nothing to open.
  for (const record of [...recordings].sort(
    (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)
  )) {
    if (record.status === 'failed' || seenRecordings.has(record.sessionId))
      continue;
    seenRecordings.add(record.sessionId);
    items.push({
      kind: 'recording',
      key: `recording:${record.sessionId}`,
      sessionId: record.sessionId,
      startedAt: record.startedAt,
      status: record.status === 'ready' ? 'ready' : 'processing',
      minutes: minutesBetween(record.startedAt, record.endedAt),
    });
  }
  return items;
}
