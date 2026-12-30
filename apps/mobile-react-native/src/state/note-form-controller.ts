import type { Note, NoteChange, NotesService } from '../data/notes-api';
import {
  RequestError,
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import {
  plainBodyOf,
  plainContent,
  readNotes,
  sameContent,
} from './notes-read';
import { Store } from './store';

export interface NoteDraft {
  readonly title: string;
  /** Null where the text has formatting and cannot be changed here. */
  readonly body: string | null;
}

/** Why the note on the server is not the one the person opened. */
export type NoteClash =
  | { readonly kind: 'changed' | 'locked' | 'deleted' }
  /** A new note whose answer was lost and that is not on the server. */
  | { readonly kind: 'missing' }
  /** Saving once more replaces this title. */
  | { readonly kind: 'title'; readonly title: string };

export interface NoteFormState {
  readonly clash: NoteClash | null;
}

/** Saved, or why not. With `conflict`, `clash` says what is in the way. */
export type NoteFormOutcome = 'saved' | RequestFailure;

export interface NoteFormOptions {
  readonly workspaceId: string;
  /** Null for a new note. */
  readonly note: Note | null;
  readonly api: NotesService;
  readonly newId: () => string;
  /** The server confirmed `note`. */
  readonly onSaved: (note: Note) => void;
}

/**
 * Creates or changes one note. Nothing counts as saved before the server's
 * answer, nothing is sent again unless the person asks, and a text that came
 * from elsewhere is never replaced.
 */
export class NoteFormController extends Store<NoteFormState> {
  /** The note as the person opened it. */
  readonly note: Note | null;
  private readonly life = new AbortController();
  /** What the server last showed of the note the next save changes. */
  private base: Note | null;
  /** The ID of a new note that may or may not be on the server. */
  private pending: string | null = null;
  /** What was sent without an answer, newest last. */
  private sent: Partial<NoteDraft>[] = [];
  /** A title from elsewhere that the person has seen. */
  private seenTitle: string | null = null;
  private waiting: NoteDraft | null = null;
  private saving = false;
  private unsettled = false;

  constructor(private readonly options: NoteFormOptions) {
    super({ clash: null });
    this.note = options.note;
    this.base = options.note;
  }

  /** True when the server may have something else than the list shows. */
  get needsReload(): boolean {
    return this.unsettled;
  }

  readonly save = ({ title, body }: NoteDraft): Promise<NoteFormOutcome> => {
    const draft = {
      title: title.trim(),
      // A line ends in one way only, so that the answer can be compared.
      body: body?.replace(/\r\n?/g, '\n') ?? null,
    };
    return this.submit(draft, () =>
      this.base ? this.change(this.base, draft) : this.create(draft)
    );
  };

  /** The person's text becomes a note of its own next to the other one. */
  readonly saveAsNew = async (): Promise<NoteFormOutcome> => {
    const draft = this.waiting;
    if (!draft || draft.body === null || this.saving) return 'stopped';
    if (this.getSnapshot().clash?.kind !== 'missing') this.pending = null;
    if (!this.pending) this.sent = [];
    this.base = null;
    return this.submit(draft, () => this.create(draft, true));
  };

  readonly keepEditing = (): void => this.patch({ clash: null });

  readonly dispose = (): void => this.life.abort();

  private async submit(
    draft: NoteDraft,
    run: () => Promise<void>
  ): Promise<NoteFormOutcome> {
    if (this.saving) return 'stopped';
    this.saving = true;
    this.waiting = draft;
    try {
      await run();
      this.patch({ clash: null });
      return 'saved';
    } catch (error) {
      this.unsettled = true;
      const failure = this.failureOf(error);
      if (failure !== 'conflict') this.patch({ clash: null });
      return failure;
    } finally {
      this.saving = false;
    }
  }

  private async create(draft: NoteDraft, agreed = false): Promise<void> {
    const { api, workspaceId, newId } = this.options;
    const { signal } = this.life;
    const lost = this.pending;
    if (lost && !agreed) {
      const found = await this.read(lost);
      // It never arrived, or somebody deleted it. Only the person knows.
      if (!found) throw this.clash({ kind: 'missing' });
      return this.adopt(found, draft);
    }
    const id = lost ?? newId();
    this.pending = id;
    this.sent.push(draft);
    let note: Note;
    try {
      note = await api.create(
        workspaceId,
        id,
        { title: draft.title, content: plainContent(draft.body ?? '') },
        signal
      );
    } catch (error) {
      if (this.failureOf(error) !== 'unconfirmed') {
        this.sent.pop();
        // Without a lost answer there is nothing to look for.
        if (!lost) this.pending = null;
      }
      throw error;
    }
    // The server answers with an earlier try as it is.
    await this.adopt(note, draft);
  }

  /** Goes on with a new note that turned out to be on the server. */
  private async adopt(found: Note, draft: NoteDraft): Promise<void> {
    this.pending = null;
    const [first = draft] = this.sent;
    this.base = {
      ...found,
      locked: false,
      title: first.title ?? '',
      content: plainContent(first.body ?? ''),
    };
    await this.change(this.base, draft, found);
  }

  private async change(
    base: Note,
    draft: NoteDraft,
    found?: Note
  ): Promise<void> {
    const { title, body } = draft;
    const titles = this.sent.flatMap((item) => item.title ?? []);
    const bodies = this.sent.flatMap((item) => item.body ?? []);
    const titleIsMine = titles.length > 0 || title !== base.title.trim();
    const bodyIsMine =
      body !== null && (bodies.length > 0 || body !== plainBodyOf(base));
    if (!titleIsMine && !bodyIsMine) return;

    // Compare with the latest note before sending.
    const theirs = found ?? (await this.read(base.id));
    if (!theirs) throw this.clash({ kind: 'deleted' });
    if (theirs.locked) throw this.clash({ kind: 'locked' });
    const theirBody = plainBodyOf(theirs);
    if (
      bodyIsMine &&
      !sameContent(theirs, base) &&
      (theirBody === null || ![...bodies, body].includes(theirBody))
    ) {
      throw this.clash({ kind: 'changed' });
    }
    const theirTitle = theirs.title.trim();
    if (
      titleIsMine &&
      ![base.title.trim(), ...titles, title, this.seenTitle].includes(
        theirTitle
      )
    ) {
      this.seenTitle = theirTitle;
      throw this.clash({ kind: 'title', title: theirTitle });
    }
    const change: NoteChange = {
      ...(titleIsMine && theirTitle !== title && { title }),
      ...(bodyIsMine && theirBody !== body && { content: plainContent(body) }),
    };
    this.confirmed(
      Object.keys(change).length > 0
        ? await this.send(theirs, change, draft)
        : theirs
    );
  }

  private async send(
    { id }: Note,
    change: NoteChange,
    { title, body }: NoteDraft
  ): Promise<Note> {
    const { api, workspaceId } = this.options;
    try {
      return await api.update(workspaceId, id, change, this.life.signal);
    } catch (error) {
      if (this.failureOf(error) === 'unconfirmed') {
        this.sent.push({
          ...(change.title !== undefined && { title }),
          ...(change.content && { body }),
        });
      }
      throw error;
    }
  }

  private confirmed(note: Note): void {
    this.base = note;
    this.sent = [];
    this.seenTitle = null;
    this.unsettled = false;
    if (!this.life.signal.aborted) this.options.onSaved(note);
  }

  /** Whatever else broke, nobody knows how far the note got. */
  private failureOf(error: unknown): RequestFailure {
    try {
      return requestFailureOf(error, this.life.signal);
    } catch {
      return 'unconfirmed';
    }
  }

  private clash(clash: NoteClash): RequestError {
    this.patch({ clash });
    return new RequestError('conflict');
  }

  private async read(id: string): Promise<Note | undefined> {
    const { api, workspaceId } = this.options;
    const notes = await readNotes(api, workspaceId, this.life.signal);
    return notes.find((note) => note.id === id);
  }

  private patch(change: Partial<NoteFormState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}
