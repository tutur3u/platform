import {
  buildHabitEntryBody,
  type HabitDetailResponse,
  type HabitEntry,
  type HabitListResponse,
  parseHabitDetailResponse,
  parseHabitEntry,
  parseHabitListResponse,
} from '../logic/habits';
import type { JsonRecord } from '../logic/shared/json';
import { parseTimestamp } from '../logic/shared/timestamp';
import {
  RequestError,
  workspacePath,
  type WorkspaceRequests,
} from './workspace-requests';

/** What a person can say in an entry. */
export type HabitEntryContent = Pick<
  HabitEntry,
  'entryDate' | 'values' | 'note' | 'tags'
>;

/** Every call stops with `stopped` once `signal` is aborted. */
export interface HabitsService {
  /** The person's own totals and streaks for every active habit. */
  list(workspaceId: string, signal: AbortSignal): Promise<HabitListResponse>;
  /** One habit with its latest entries, of every member. */
  detail(
    workspaceId: string,
    habitId: string,
    signal: AbortSignal
  ): Promise<HabitDetailResponse>;
  /**
   * Adds an entry, or replaces the day's one where a habit has one a day. The
   * server applies one `key` once: a repeat returns the first entry, and fails
   * with `conflict` when that entry was deleted since.
   */
  createEntry(
    workspaceId: string,
    habitId: string,
    key: string,
    entry: HabitEntryContent,
    signal: AbortSignal
  ): Promise<HabitEntry>;
  /** Only the person's own entries can be changed. */
  updateEntry(
    workspaceId: string,
    entry: HabitEntry,
    content: HabitEntryContent,
    primaryMetricKey: string,
    signal: AbortSignal
  ): Promise<HabitEntry>;
  deleteEntry(
    workspaceId: string,
    entry: HabitEntry,
    signal: AbortSignal
  ): Promise<void>;
}

/** Habits through the routes `apps/mobile` uses. */
export class HabitsApi implements HabitsService {
  constructor(private readonly requests: WorkspaceRequests) {}

  async list(workspaceId: string, signal: AbortSignal) {
    const body = await this.requests
      .read(`${habitsPath(workspaceId)}?scope=self`, signal)
      .catch((error: unknown) => {
        // A workspace without habits answers as if the route did not exist.
        throw error instanceof RequestError && error.failure === 'gone'
          ? new RequestError('notEnabled')
          : error;
      });
    const list = readable(body, ['trackers'], parseHabitListResponse);
    if (!list.viewerUserId) throw new RequestError('malformed');
    return list;
  }

  async detail(workspaceId: string, habitId: string, signal: AbortSignal) {
    const body = await this.requests.read(
      `${habitPath(workspaceId, habitId)}?scope=self`,
      signal
    );
    const detail = readable(body, ['entries'], parseHabitDetailResponse);
    if (detail.tracker.id !== habitId) throw new RequestError('malformed');
    return detail;
  }

  async createEntry(
    workspaceId: string,
    habitId: string,
    key: string,
    entry: HabitEntryContent,
    signal: AbortSignal
  ) {
    const { body } = await this.requests.write(
      'POST',
      `${habitPath(workspaceId, habitId)}/entries`,
      { ...buildHabitEntryBody(entry), idempotency_key: key },
      signal
    );
    return savedEntry(body, habitId);
  }

  async updateEntry(
    workspaceId: string,
    entry: HabitEntry,
    content: HabitEntryContent,
    primaryMetricKey: string,
    signal: AbortSignal
  ) {
    const primary = content.values[primaryMetricKey];
    const { body } = await this.requests.write(
      'PATCH',
      entryPath(workspaceId, entry),
      {
        ...buildHabitEntryBody(content),
        // Whatever is left out keeps its old value on the server.
        occurred_at: (
          parseTimestamp(entry.occurredAt) ?? new Date()
        ).toISOString(),
        primary_value:
          typeof primary === 'boolean'
            ? Number(primary)
            : typeof primary === 'number'
              ? primary
              : null,
        note: content.note,
        tags: content.tags,
      },
      signal
    );
    const saved = savedEntry(body, entry.trackerId);
    if (saved.id !== entry.id) throw new RequestError('unconfirmed');
    return saved;
  }

  async deleteEntry(
    workspaceId: string,
    entry: HabitEntry,
    signal: AbortSignal
  ) {
    await this.requests.write(
      'DELETE',
      entryPath(workspaceId, entry),
      undefined,
      signal
    );
  }
}

const habitsPath = (workspaceId: string) =>
  `${workspacePath(workspaceId)}/habit-trackers`;
const habitPath = (workspaceId: string, habitId: string) =>
  `${habitsPath(workspaceId)}/${encodeURIComponent(habitId)}`;

const entryPath = (workspaceId: string, { id, trackerId }: HabitEntry) =>
  `${habitPath(workspaceId, trackerId)}/entries/${encodeURIComponent(id)}`;

/**
 * The server refuses a repeated key for two reasons: the entry was removed
 * since, or the key belongs to an entry with other content.
 */
export const entryWasRemoved = (error: unknown): boolean =>
  error instanceof RequestError &&
  error.failure === 'conflict' &&
  (error.reason?.includes('since been removed') ?? false);

/** The server's answer to a write proves it only when it shows the entry. */
function savedEntry(body: JsonRecord, habitId: string): HabitEntry {
  try {
    const entry = parseHabitEntry(body.entry);
    if (entry.trackerId === habitId) return entry;
  } catch {
    // Reported below.
  }
  throw new RequestError('unconfirmed');
}

/** The parsers read a missing list as an empty one, which would hide habits. */
function readable<T>(
  body: JsonRecord,
  lists: readonly string[],
  parse: (body: JsonRecord) => T
): T {
  if (!lists.every((key) => Array.isArray(body[key]))) {
    throw new RequestError('malformed');
  }
  try {
    return parse(body);
  } catch {
    throw new RequestError('malformed');
  }
}
