import type { MessageKey } from '../l10n';
import {
  asNonEmptyTrimmedString,
  isRecord,
  type JsonRecord,
} from '../logic/shared/json';
import type { GoogleCalendar, NewGoogleEvent } from './calendar-add-api';
import { parseBody } from './calendar-api';
import { KeptAccounts } from './kept-accounts';

/** One encrypted entry on this phone. */
export interface PhoneEntry {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  remove(): Promise<void>;
}

/** A request for a new event that no answer has settled yet. */
export interface SentAdd {
  /** Sent again exactly as it was. */
  readonly body: string;
  readonly calendar: GoogleCalendar;
  /** The zone in which the person chose the times. */
  readonly timeZone: string;
  /** When it was first sent, in milliseconds. */
  readonly sentAt: number;
}

/** What is kept for one person in one workspace: at most one request. */
export interface KeptAdd {
  /** `note` means that a request got too old, and that its text is deleted. */
  read(): Promise<SentAdd | 'note' | null>;
  /** Stores nothing once `signal` is aborted, also while it waits its turn. */
  write(add: SentAdd, signal: AbortSignal): Promise<void>;
  /** Deletes the text and leaves only the note that there was a request. */
  toNote(): Promise<void>;
  remove(): Promise<void>;
}

const LONGEST_MS = 7 * 24 * 60 * 60_000;

/** Whether a request is no longer kept. A clock that was set back counts too. */
export const isTooOld = ({ sentAt }: Pick<SentAdd, 'sentAt'>, now: number) =>
  now - sentAt > LONGEST_MS || sentAt > now + LONGEST_MS;

/** The event in a request; null when it does not belong to its calendar. */
export function eventOf({
  body,
  calendar,
}: Pick<SentAdd, 'body' | 'calendar'>): NewGoogleEvent | null {
  const event = parseBody(body);
  if (!event || event.connectionId !== calendar.connectionId) return null;
  const { requestId, connectionId, title, description, location } = event;
  const { start_at, end_at } = event;
  return typeof requestId === 'string' &&
    requestId !== '' &&
    typeof connectionId === 'string' &&
    typeof title === 'string' &&
    typeof description === 'string' &&
    typeof location === 'string' &&
    isTime(start_at) &&
    isTime(end_at)
    ? {
        requestId,
        connectionId,
        title,
        description,
        location,
        start_at,
        end_at,
      }
    : null;
}

const isTime = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));

/**
 * Keeps requests that are not confirmed while the app is closed, for each
 * account apart. Signing out deletes those of that account. The steps run one
 * after the other.
 */
export class KeptAdds {
  private last: Promise<unknown> = Promise.resolve();

  private readonly accounts: KeptAccounts;

  constructor(
    entry: PhoneEntry,
    private readonly now: () => number = Date.now
  ) {
    this.accounts = new KeptAccounts(entry);
  }

  for(userId: string, workspaceId: string): KeptAdd {
    const put = (value: unknown, signal?: AbortSignal) =>
      this.next(async () => {
        if (signal?.aborted) return;
        const kept = await this.load(userId);
        // The account can be left, and its part deleted, while the phone reads.
        if (signal?.aborted) return;
        const { [workspaceId]: _old, ...others } = kept;
        await this.save(
          userId,
          value === null ? others : { ...others, [workspaceId]: value }
        );
      });
    return {
      read: () =>
        this.next(async () => {
          const add = (await this.load(userId))[workspaceId];
          if (add === undefined) return null;
          return addOf(add, workspaceId) ?? 'note';
        }),
      write: (add, signal) => put({ ...add, workspaceId }, signal),
      toNote: () => put(NOTE),
      remove: () => put(null),
    };
  }

  /** What signing out would delete, in words. */
  readonly unsaved = async (userId: string): Promise<readonly MessageKey[]> =>
    (await this.workspacesOf(userId)).length > 0 ? ['calendarAddKept'] : [];

  /** Where this account has a request that is not settled. */
  readonly workspacesOf = (userId: string): Promise<readonly string[]> =>
    this.next(async () =>
      Object.entries(await this.load(userId)).flatMap(([id, add]) =>
        addOf(add, id) ? [id] : []
      )
    );

  /**
   * Deletes the text of old requests, whoever is signed in, and what an earlier
   * installation left. Called when the app starts.
   */
  readonly tidy = (): Promise<void> =>
    this.next(async () => {
      for (const userId of await this.accounts.owners()) {
        await this.load(userId);
      }
    }).catch(() => {});

  /** Deletes what `userId` has here. Called when the person signs out. */
  readonly forget = (userId: string): Promise<void> =>
    this.next(() => this.accounts.write(userId, null)).catch(() => {});

  private next<T>(step: () => Promise<T>): Promise<T> {
    const result = this.last.then(step);
    this.last = result.catch(() => {});
    return result;
  }

  /** What this account has here, without the text of requests that are old. */
  private async load(userId: string): Promise<JsonRecord> {
    const kept = (await this.accounts.read(userId))?.adds;
    if (!isRecord(kept)) return {};
    const adds: Record<string, unknown> = {};
    let changed = false;
    for (const [workspaceId, add] of Object.entries(kept)) {
      const known = addOf(add, workspaceId);
      const keep = known !== null && !isTooOld(known, this.now());
      adds[workspaceId] = keep ? add : NOTE;
      changed ||= !keep && !isNote(add);
    }
    if (changed) await this.save(userId, adds);
    return adds;
  }

  private save(userId: string, adds: JsonRecord): Promise<void> {
    const some = Object.keys(adds).length > 0;
    return this.accounts.write(userId, some ? { adds } : null);
  }
}

const NOTE = { note: true } as const;
const isNote = (value: unknown) => isRecord(value) && value.note === true;

/** Null for a note, and for a request that is not of this workspace. */
function addOf(value: unknown, workspaceId: string): SentAdd | null {
  if (!isRecord(value) || value.workspaceId !== workspaceId) return null;
  const { body, timeZone, sentAt } = value;
  const row = isRecord(value.calendar) ? value.calendar : {};
  const connectionId = asNonEmptyTrimmedString(row.connectionId);
  const accountEmail = asNonEmptyTrimmedString(row.accountEmail);
  const name = asNonEmptyTrimmedString(row.name);
  if (
    typeof body !== 'string' ||
    typeof timeZone !== 'string' ||
    typeof sentAt !== 'number' ||
    !connectionId ||
    !accountEmail ||
    !name
  ) {
    return null;
  }
  const add = {
    body,
    timeZone,
    sentAt,
    calendar: { connectionId, accountEmail, name },
  };
  return eventOf(add) ? add : null;
}
