import { isRecord, type JsonRecord } from '../logic/shared/json';
import { type NoteOffers, noteOffers } from './note-offers';
import {
  RequestError,
  workspacePath,
  type WorkspaceRequests,
} from './workspace-requests';

/** What a note holds, as the server stores it: a TipTap document. */
export type NoteContent = Readonly<Record<string, unknown>>;

export interface Note {
  readonly id: string;
  readonly title: string;
  /** Null when it is not a document this app knows. */
  readonly content: NoteContent | null;
  /** Encrypted elsewhere: neither title nor text can be read here. */
  readonly locked: boolean;
  readonly archived: boolean;
  /** Empty when the server does not say. */
  readonly updatedAt: string;
}

export interface NoteChange {
  readonly title?: string;
  readonly content?: NoteContent;
  readonly archived?: boolean;
}

export interface NotesService {
  readonly offers: NoteOffers;
  /** The person's own notes, with their whole content. */
  list(
    workspaceId: string,
    archived: boolean,
    signal: AbortSignal
  ): Promise<readonly Note[]>;
  /**
   * The server creates one note for one `id`: a repeat returns that note as it
   * is now, whatever `content` says.
   */
  create(
    workspaceId: string,
    id: string,
    note: { readonly title: string; readonly content: NoteContent },
    signal: AbortSignal
  ): Promise<Note>;
  /** Replaces what `change` names and leaves the rest. */
  update(
    workspaceId: string,
    id: string,
    change: NoteChange,
    signal: AbortSignal
  ): Promise<Note>;
  /** For good. */
  remove(workspaceId: string, id: string, signal: AbortSignal): Promise<void>;
}

/** Notes through the routes `apps/mobile` uses. */
export class NotesApi implements NotesService {
  constructor(
    private readonly requests: WorkspaceRequests,
    private readonly userId: string,
    readonly offers: NoteOffers = noteOffers
  ) {}

  async list(workspaceId: string, archived: boolean, signal: AbortSignal) {
    const rows = await this.requests.readList(
      `${notesPath(workspaceId)}?archived=${archived}`,
      signal
    );
    return rows.map((row) => {
      const note = this.ownNote(row, workspaceId);
      // A list with something else in it is not this person's list of notes.
      if (note?.archived !== archived) throw new RequestError('malformed');
      return note;
    });
  }

  async create(
    workspaceId: string,
    id: string,
    note: { readonly title: string; readonly content: NoteContent },
    signal: AbortSignal
  ) {
    const { body } = await this.requests.write(
      'POST',
      notesPath(workspaceId),
      { id, ...note },
      signal
    );
    return this.savedNote(body, workspaceId, id);
  }

  async update(
    workspaceId: string,
    id: string,
    change: NoteChange,
    signal: AbortSignal
  ) {
    if (!this.offers.change) throw new RequestError('refused');
    const { body } = await this.requests.write(
      'PUT',
      notePath(workspaceId, id),
      change,
      signal
    );
    return this.savedNote(body, workspaceId, id);
  }

  async remove(workspaceId: string, id: string, signal: AbortSignal) {
    if (!this.offers.remove) throw new RequestError('refused');
    await this.requests.write(
      'DELETE',
      notePath(workspaceId, id),
      undefined,
      signal
    );
  }

  /** The server's answer to a write proves it only when it shows the note. */
  private savedNote(row: unknown, workspaceId: string, id: string): Note {
    const note = this.ownNote(row, workspaceId);
    if (note?.id !== id) throw new RequestError('unconfirmed');
    return note;
  }

  private ownNote(row: unknown, workspaceId: string): Note | null {
    return isRecord(row) &&
      row.ws_id === workspaceId &&
      row.creator_id === this.userId
      ? parseNote(row)
      : null;
  }
}

const notesPath = (workspaceId: string) =>
  `${workspacePath(workspaceId)}/notes`;
const notePath = (workspaceId: string, id: string) =>
  `${notesPath(workspaceId)}/${encodeURIComponent(id)}`;

/** A note with content nobody can read still has its place in the list. */
function parseNote(row: JsonRecord): Note | null {
  const { id, title, content, archived } = row;
  if (typeof id !== 'string' || id === '') return null;
  const updatedAt = row.updated_at ?? row.created_at;
  // Also where the document itself cannot be shown.
  const locked =
    isRecord(content) &&
    isRecord(content.attrs) &&
    content.attrs.tuturuuuLock !== undefined;
  return {
    id,
    title: typeof title === 'string' && !locked ? title : '',
    content: locked ? null : documentOf(content),
    locked,
    archived: archived === true,
    updatedAt: typeof updatedAt === 'string' ? updatedAt : '',
  };
}

/** A list inside a list counts four times: two nodes with their contents. */
const DEEPEST = 200;

/** Far deeper than anyone writes, and more than the app can work with. */
function isTooDeep(content: NoteContent): boolean {
  let level: unknown[] = [content];
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth > DEEPEST) return true;
    const next: unknown[] = [];
    for (const value of level) {
      if (typeof value !== 'object' || value === null) continue;
      for (const inside of Object.values(value)) {
        if (typeof inside === 'object') next.push(inside);
      }
    }
    level = next;
  }
  return false;
}

function documentOf(content: unknown): NoteContent | null {
  // A note nobody has written in yet.
  if (content === null || content === undefined) {
    return { type: 'doc', content: [] };
  }
  return isRecord(content) && content.type === 'doc' && !isTooDeep(content)
    ? content
    : null;
}
