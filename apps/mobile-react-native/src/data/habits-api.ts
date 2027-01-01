import {
  buildHabitEntryBody,
  buildHabitTrackerBody,
  type HabitDetailResponse,
  type HabitEntry,
  type HabitListResponse,
  type HabitTracker,
  parseHabitDetailResponse,
  parseHabitEntry,
  parseHabitListResponse,
  parseHabitTracker,
} from '../logic/habits';
import type { JsonRecord } from '../logic/shared/json';
import { isFullTimestamp, parseTimestamp } from '../logic/shared/timestamp';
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

/** A new entry, with the time it was logged. */
export type NewHabitEntry = HabitEntryContent & { readonly occurredAt: Date };

/** What became of the operation with one key. */
export interface SettledEntry {
  /** As it is now. */
  readonly entry: HabitEntry | null;
  /**
   * `removed` was logged and then deleted. `neverSaved` cannot be logged any
   * more. Null when the server did not say, which decides nothing.
   */
  readonly outcome: 'saved' | 'removed' | 'neverSaved' | null;
  /**
   * The version of `entry` that the operation itself wrote, from 1 on. Null
   * unless the server says that nobody wrote to it since, and when.
   */
  readonly ownRevision: number | null;
}

/** What a person sets for a habit. */
export type HabitContent = Omit<
  HabitTracker,
  | 'id'
  | 'wsId'
  | 'createdBy'
  | 'archivedAt'
  | 'createdAt'
  | 'updatedAt'
  | 'plan'
>;

/** Every call stops with `stopped` once `signal` is aborted. */
export interface HabitsService {
  /**
   * The person's own totals and streaks for every active habit, as of their
   * calendar day `today`.
   */
  list(
    workspaceId: string,
    today: string,
    signal: AbortSignal
  ): Promise<HabitListResponse>;
  /** One habit with its latest entries, of every member. */
  detail(
    workspaceId: string,
    habitId: string,
    today: string,
    signal: AbortSignal
  ): Promise<HabitDetailResponse>;
  /** All entries of the person for one habit, the earliest day first. */
  ownEntries(
    workspaceId: string,
    habitId: string,
    signal: AbortSignal
  ): Promise<readonly HabitEntry[]>;
  /**
   * The server applies one `key` once: a repeat returns the first habit as it
   * is now, whatever `content` says, with `created` false.
   */
  createHabit(
    workspaceId: string,
    key: string,
    content: HabitContent,
    signal: AbortSignal
  ): Promise<{ readonly habit: HabitTracker; readonly created: boolean }>;
  /**
   * Sends only where `content` differs from `habit`. Fails with `conflict` when
   * the server has a later version than `habit`. Another goal counts from
   * `today` on: the server keeps the one that earlier days had.
   */
  updateHabit(
    workspaceId: string,
    habit: HabitTracker,
    content: HabitContent,
    today: string,
    signal: AbortSignal
  ): Promise<HabitTracker>;
  /**
   * From `today` on. Fails with `conflict` when the server has a later version
   * than `habit`, unless it is archived already.
   */
  archiveHabit(
    workspaceId: string,
    habit: HabitVersion,
    today: string,
    signal: AbortSignal
  ): Promise<void>;
  /** The habits that were archived, the latest first. */
  listArchived(
    workspaceId: string,
    today: string,
    signal: AbortSignal
  ): Promise<readonly HabitTracker[]>;
  /**
   * Brings back a habit with its entries. A repeat changes nothing. Fails with
   * `conflict` when the server has a later version than `habit`.
   */
  restoreHabit(
    workspaceId: string,
    habit: HabitVersion,
    today: string,
    signal: AbortSignal
  ): Promise<void>;
  /**
   * Adds an entry. The server applies one `key` once: a repeat returns the
   * first entry, and fails with `conflict` when that entry was deleted since.
   */
  createEntry(
    workspaceId: string,
    habitId: string,
    key: string,
    entry: NewHabitEntry,
    signal: AbortSignal,
    /**
     * For a habit with one entry a day: fails with `conflict` when the day has
     * one from elsewhere, which the server would replace otherwise.
     */
    onlyNew: boolean
  ): Promise<HabitEntry>;
  /**
   * Only the person's own entries can be changed. Fails with `conflict` when
   * the server has a later version than `entry`, or than `ownRevision`.
   */
  updateEntry(
    workspaceId: string,
    entry: HabitEntry,
    content: HabitEntryContent,
    primaryMetricKey: string,
    signal: AbortSignal,
    ownRevision?: number | null
  ): Promise<HabitEntry>;
  /**
   * Ends the operation `key`. After that a late request with the same key logs
   * nothing.
   */
  settleEntry(
    workspaceId: string,
    habitId: string,
    key: string,
    signal: AbortSignal
  ): Promise<SettledEntry>;
  /** Fails with `conflict` as `updateEntry` does. */
  deleteEntry(
    workspaceId: string,
    entry: HabitEntry,
    signal: AbortSignal,
    ownRevision?: number | null
  ): Promise<void>;
}

/** The most entries the server gives at once. */
const PAGE = 1000;
/** Far more entries than one person logs for a habit. */
const MOST_PAGES = 20;

/** Habits through the routes `apps/mobile` uses. */
export class HabitsApi implements HabitsService {
  constructor(private readonly requests: WorkspaceRequests) {}

  list(workspaceId: string, today: string, signal: AbortSignal) {
    return this.readList(workspaceId, ownQuery(today), signal);
  }

  private async readList(
    workspaceId: string,
    query: string,
    signal: AbortSignal
  ) {
    const body = await this.requests
      .read(`${habitsPath(workspaceId)}?${query}`, signal)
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

  async detail(
    workspaceId: string,
    habitId: string,
    today: string,
    signal: AbortSignal
  ) {
    const body = await this.requests.read(
      `${habitPath(workspaceId, habitId)}?${ownQuery(today)}`,
      signal
    );
    const detail = readable(body, ['entries'], parseHabitDetailResponse);
    if (detail.tracker.id !== habitId) throw new RequestError('malformed');
    return detail;
  }

  async ownEntries(workspaceId: string, habitId: string, signal: AbortSignal) {
    const found: HabitEntry[] = [];
    let after = '';
    for (let page = 0; page < MOST_PAGES; page++) {
      const body = await this.requests.read(
        `${habitPath(workspaceId, habitId)}/entries?limit=${PAGE}${after}`,
        signal
      );
      found.push(
        ...readable(body, ['entries'], ({ entries }) =>
          (entries as unknown[]).map(parseHabitEntry)
        )
      );
      if (typeof body.next !== 'string' || !body.next) return found;
      after = `&after=${encodeURIComponent(body.next)}`;
    }
    // A part of them would give wrong days, without anything that says so.
    throw new RequestError('unavailable');
  }

  async createHabit(
    workspaceId: string,
    key: string,
    content: HabitContent,
    signal: AbortSignal
  ) {
    const { body } = await this.requests.write(
      'POST',
      habitsPath(workspaceId),
      { ...habitBody(content), creation_key: key },
      signal
    );
    return { habit: savedHabit(body), created: body.created !== false };
  }

  async updateHabit(
    workspaceId: string,
    habit: HabitTracker,
    content: HabitContent,
    today: string,
    signal: AbortSignal
  ) {
    const changed = changedKeys(habit, content);
    const { body } = await this.requests.write(
      'PATCH',
      `${habitPath(workspaceId, habit.id)}?today=${encodeURIComponent(today)}`,
      {
        ...Object.fromEntries(
          Object.entries(habitBody(content)).filter(
            ([key]) => changed.includes(key) || ALWAYS_SENT.has(key)
          )
        ),
        // Without it the server refuses another goal for a habit with a plan.
        expected_updated_at: habit.updatedAt,
      },
      signal
    );
    const saved = savedHabit(body);
    if (saved.id !== habit.id) throw new RequestError('unconfirmed');
    return saved;
  }

  async archiveHabit(
    workspaceId: string,
    habit: HabitVersion,
    today: string,
    signal: AbortSignal
  ) {
    await this.requests.write(
      'DELETE',
      `${habitPath(workspaceId, habit.id)}${versionQuery(habit, today)}`,
      undefined,
      signal
    );
  }

  async listArchived(workspaceId: string, today: string, signal: AbortSignal) {
    const { trackers } = await this.readList(
      workspaceId,
      `${ownQuery(today)}&archived=include`,
      signal
    );
    const at = ({ archivedAt }: HabitTracker) =>
      (archivedAt && parseTimestamp(archivedAt)?.getTime()) || 0;
    return trackers
      .flatMap(({ tracker }) => (tracker.archivedAt ? [tracker] : []))
      .sort((a, b) => at(b) - at(a));
  }

  async restoreHabit(
    workspaceId: string,
    habit: HabitVersion,
    today: string,
    signal: AbortSignal
  ) {
    const { body } = await this.requests.write(
      'POST',
      `${habitPath(workspaceId, habit.id)}/restore${versionQuery(habit, today)}`,
      undefined,
      signal
    );
    const { id, archivedAt } = savedHabit(body);
    if (id !== habit.id || archivedAt) throw new RequestError('unconfirmed');
  }

  async createEntry(
    workspaceId: string,
    habitId: string,
    key: string,
    entry: NewHabitEntry,
    signal: AbortSignal,
    onlyNew: boolean
  ) {
    const path = `${habitPath(workspaceId, habitId)}/entries`;
    const content = { ...buildHabitEntryBody(entry), idempotency_key: key };
    const { body } = onlyNew
      ? await this.requests
          .write('POST', `${path}/if-absent`, content, signal)
          .catch(withoutRoute)
      : await this.requests.write('POST', path, content, signal);
    return savedEntry(body, habitId);
  }

  async settleEntry(
    workspaceId: string,
    habitId: string,
    key: string,
    signal: AbortSignal
  ): Promise<SettledEntry> {
    const { body } = await this.requests
      .write(
        'POST',
        `${habitPath(workspaceId, habitId)}/entries/settle`,
        { idempotency_key: key },
        signal
      )
      .catch(withoutRoute);
    const entry = body.entry === null ? null : savedEntry(body, habitId);
    const { is_own_version: isOwn, revision } = body;
    const isProof =
      entry !== null &&
      body.outcome === 'saved' &&
      isFullTimestamp(entry.updatedAt) &&
      isOwn === true &&
      Number.isSafeInteger(revision) &&
      Number(revision) >= 1;
    const gone =
      body.outcome === 'removed'
        ? 'removed'
        : body.outcome === 'never_saved'
          ? 'neverSaved'
          : null;
    return {
      entry,
      outcome: entry ? 'saved' : gone,
      ownRevision: isProof ? Number(revision) : null,
    };
  }

  async updateEntry(
    workspaceId: string,
    entry: HabitEntry,
    content: HabitEntryContent,
    primaryMetricKey: string,
    signal: AbortSignal,
    ownRevision: number | null = null
  ) {
    const version = seenVersion(entry, ownRevision);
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
        ...version,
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
    signal: AbortSignal,
    ownRevision: number | null = null
  ) {
    const version = queryOf(Object.entries(seenVersion(entry, ownRevision)));
    await this.requests.write(
      'DELETE',
      `${entryPath(workspaceId, entry)}${version}`,
      undefined,
      signal
    );
  }
}

/** Every change includes these, also when they stay as they are. */
const ALWAYS_SENT: ReadonlySet<string> = new Set([
  'use_case',
  'template_category',
  'composer_mode',
  'composer_config',
]);

/** Whatever else is left out keeps its old value on the server. */
const habitBody = (content: HabitContent): Record<string, unknown> => ({
  ...buildHabitTrackerBody(content),
  description: content.description?.trim() || null,
  quick_add_values: [...content.quickAddValues],
});

function changedKeys(from: HabitContent, to: HabitContent): string[] {
  const before = habitBody(from);
  const after = habitBody(to);
  return Object.keys({ ...before, ...after }).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])
  );
}

/** Whether both log the same on the same day. */
export function sameContent(
  a: HabitEntryContent,
  b: HabitEntryContent
): boolean {
  const text = ({ entryDate, values, note, tags }: HabitEntryContent) =>
    JSON.stringify([
      entryDate.slice(0, 10),
      Object.entries(values)
        .filter(([, value]) => value !== null)
        .sort(([left], [right]) => (left < right ? -1 : 1)),
      note || null,
      tags,
    ]);
  return text(a) === text(b);
}

/** What tells the server which version of a habit the person saw. */
export type HabitVersion = Pick<HabitTracker, 'id' | 'updatedAt'>;

export type HabitPart = keyof HabitContent;

/** What a person would see change from one to the other. */
export const changedParts = (
  from: HabitContent,
  to: HabitContent
): HabitPart[] =>
  changedKeys(from, to).map(
    (key) =>
      key.replace(/_(\w)/g, (_, letter: string) =>
        letter.toUpperCase()
      ) as HabitPart
  );

export const sameHabit = (a: HabitContent, b: HabitContent): boolean =>
  changedKeys(a, b).length === 0;

/** The server writes nothing over a version the phone has not seen. */
const asLastRead = ({ updatedAt }: { readonly updatedAt: string }) =>
  updatedAt ? { expected_updated_at: updatedAt } : {};

/** For a request without a body. The time is encoded, as it may have a plus. */
function versionQuery(
  { updatedAt }: { readonly updatedAt: string },
  today?: string
): string {
  return queryOf([
    ...(today ? [['today', today] as const] : []),
    ...Object.entries(asLastRead({ updatedAt })),
  ]);
}

const queryOf = (values: readonly (readonly [string, string | number])[]) =>
  values.length > 0
    ? `?${values.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`
    : '';

/**
 * What a change or a deletion of an entry names. Its time is always part of it,
 * and a revision never goes without it.
 */
function seenVersion({ updatedAt }: HabitEntry, ownRevision: number | null) {
  if (!updatedAt) throw new RequestError('malformed');
  return {
    expected_updated_at: updatedAt,
    ...(ownRevision === null ? {} : { expected_revision: ownRevision }),
  };
}

/** Without `today` the server would count the days by UTC. */
const ownQuery = (today: string) =>
  `scope=self&today=${encodeURIComponent(today)}`;

const habitsPath = (workspaceId: string) =>
  `${workspacePath(workspaceId)}/habit-trackers`;
const habitPath = (workspaceId: string, habitId: string) =>
  `${habitsPath(workspaceId)}/${encodeURIComponent(habitId)}`;

const entryPath = (workspaceId: string, { id, trackerId }: HabitEntry) =>
  `${habitPath(workspaceId, trackerId)}/entries/${encodeURIComponent(id)}`;

function savedHabit(body: JsonRecord): HabitTracker {
  try {
    return parseHabitTracker(body.tracker);
  } catch {
    throw new RequestError('unconfirmed');
  }
}

/**
 * The server refuses a repeated key for two reasons: the entry was removed
 * since, or the key belongs to an entry with other content.
 */
export const entryWasRemoved = (error: unknown): boolean =>
  error instanceof RequestError &&
  error.failure === 'conflict' &&
  (error.reason?.includes('since been removed') ?? false);

/** The other one of these reasons. */
export const keyWasUsed = (error: unknown): boolean =>
  error instanceof RequestError &&
  error.failure === 'conflict' &&
  (error.reason?.includes('already used for a different') ?? false);

/** A server that does not have a route yet has not decided anything. */
function withoutRoute(error: unknown): never {
  const isMissing =
    error instanceof RequestError &&
    (error.failure === 'gone' ||
      // The habit routes say why they refuse something.
      (error.failure === 'refused' && error.reason === null));
  throw isMissing ? new RequestError('unavailable') : error;
}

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
