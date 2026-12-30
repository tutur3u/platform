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
import type { DraftPlace } from './unsaved-drafts';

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
  /** A new note that is on the server with another title or text. */
  | { readonly kind: 'saved' }
  /** Saving once more replaces this title. */
  | { readonly kind: 'title'; readonly title: string };

/** What the next save has to know about the earlier ones. */
interface NoteFormMemory {
  /** What the server last showed of the note the next save changes. */
  base: Note | null;
  /** The ID of a new note that may or may not be on the server. */
  pending: string | null;
  /** What was sent and not confirmed, newest last. */
  sent: Partial<NoteDraft>[];
  /** A title from elsewhere that the person has seen. */
  seenTitle: string | null;
  /** True once the person was told of another text. */
  seenText: boolean;
}

/** All a new form needs to go on where an earlier one was cut off. */
export interface UnsavedNote {
  /** The note as the person opened it; null for a new one. */
  readonly note: Note | null;
  readonly draft: NoteDraft;
  readonly memory: NoteFormMemory;
}

const startWith = (base: Note | null): NoteFormMemory => ({
  base,
  pending: null,
  sent: [],
  seenTitle: null,
  seenText: false,
});

/** The same text as a new note, where its own cannot be changed. */
export const asNewNote = ({ draft }: UnsavedNote): UnsavedNote => ({
  note: null,
  draft: { ...draft, body: draft.body ?? '' },
  memory: startWith(null),
});

export interface NoteFormState {
  readonly clash: NoteClash | null;
}

/** Saved, or why not. With `conflict`, `clash` says what is in the way. */
export type NoteFormOutcome = 'saved' | RequestFailure;

export interface NoteFormOptions {
  readonly workspaceId: string;
  /** Null for a new note. */
  readonly note: Note | null;
  /** Goes on with this instead of `note`. */
  readonly unsaved?: UnsavedNote | null;
  readonly drafts: DraftPlace<UnsavedNote>;
  readonly api: NotesService;
  readonly newId: () => string;
  /** The server confirmed `note`. */
  readonly onSaved: (note: Note) => void;
  /** Called with the text kept in `drafts`. */
  readonly onSessionEnded: () => void;
}

/**
 * Creates or changes one note. Nothing counts as saved before the server's
 * answer, nothing is sent again unless the person asks, and a text that came
 * from elsewhere is never replaced.
 */
export class NoteFormController extends Store<NoteFormState> {
  /** The note as the person opened it. */
  readonly note: Note | null;
  /** What an earlier form could not save. */
  readonly unsaved: NoteDraft | null;
  private readonly life = new AbortController();
  private readonly memory: NoteFormMemory;
  private waiting: NoteDraft | null = null;
  private saving = false;
  private unsettled = false;

  constructor(private readonly options: NoteFormOptions) {
    super({ clash: null });
    const { unsaved } = options;
    this.note = unsaved ? unsaved.note : options.note;
    this.unsaved = unsaved?.draft ?? null;
    this.memory = unsaved?.memory ?? startWith(this.note);
  }

  /** True when the server may have something else than the list shows. */
  get needsReload(): boolean {
    return this.unsettled;
  }

  /** Null when there is nothing to lose. */
  readonly keepDraft = (draft: NoteDraft | null): void => {
    if (this.life.signal.aborted) return;
    const { note, memory } = this;
    if (draft) this.options.drafts.keep({ note, draft, memory });
    else this.options.drafts.drop();
  };

  readonly save = ({ title, body }: NoteDraft): Promise<NoteFormOutcome> => {
    const draft = {
      title: title.trim(),
      // A line ends in one way only, so that the answer can be compared.
      body: body?.replace(/\r\n?/g, '\n') ?? null,
    };
    return this.submit(draft, () =>
      this.memory.base
        ? this.change(this.memory.base, draft)
        : this.create(draft)
    );
  };

  /** The person's text becomes a note of its own next to the other one. */
  readonly saveAsNew = async (): Promise<NoteFormOutcome> => {
    const draft = this.waiting;
    if (!draft || draft.body === null || this.saving) return 'stopped';
    if (this.getSnapshot().clash?.kind !== 'missing') {
      this.memory.pending = null;
    }
    this.patch({ clash: null });
    if (!this.memory.pending) this.memory.sent = [];
    this.memory.base = null;
    this.memory.seenTitle = null;
    this.memory.seenText = false;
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
      if (failure === 'signInAgain') this.options.onSessionEnded();
      return failure;
    } finally {
      this.saving = false;
    }
  }

  private async create(draft: NoteDraft, agreed = false): Promise<void> {
    const { api, workspaceId, newId } = this.options;
    const { signal } = this.life;
    const lost = this.memory.pending;
    if (lost && !agreed) {
      const found = await this.read(lost);
      // It never arrived, or somebody deleted it. Only the person knows.
      if (!found) throw this.clash({ kind: 'missing' });
      return this.adopt(found, draft);
    }
    const id = lost ?? newId();
    this.memory.pending = id;
    const settle = this.sending(draft);
    let note: Note;
    try {
      note = await api.create(
        workspaceId,
        id,
        { title: draft.title, content: plainContent(draft.body ?? '') },
        signal
      );
    } catch (error) {
      // Without a lost answer there is nothing to look for.
      if (settle(error) && !lost) this.memory.pending = null;
      throw error;
    }
    if (!lost && !api.offers.change) return this.confirmed(note);
    // The server answers with an earlier try as it is.
    await this.adopt(note, draft);
  }

  /** Goes on with a new note that turned out to be on the server. */
  private async adopt(found: Note, draft: NoteDraft): Promise<void> {
    if (!this.options.api.offers.change) {
      if (
        found.title.trim() !== draft.title ||
        plainBodyOf(found) !== draft.body
      ) {
        throw this.clash({ kind: 'saved' });
      }
      return this.confirmed(found);
    }
    this.memory.pending = null;
    const [first = draft] = this.memory.sent;
    this.memory.base = {
      ...found,
      locked: false,
      title: first.title ?? '',
      content: plainContent(first.body ?? ''),
    };
    await this.change(this.memory.base, draft, found);
  }

  private async change(
    base: Note,
    draft: NoteDraft,
    found?: Note
  ): Promise<void> {
    const { title, body } = draft;
    const titles = this.memory.sent.flatMap((item) => item.title ?? []);
    const bodies = this.memory.sent.flatMap((item) => item.body ?? []);
    // Going back to the first one is a choice, too, once another was seen.
    const { seenTitle, seenText } = this.memory;
    const titleIsMine =
      titles.length > 0 || seenTitle !== null || title !== base.title.trim();
    const bodyIsMine =
      body !== null &&
      (bodies.length > 0 || seenText || body !== plainBodyOf(base));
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
      this.memory.seenText = true;
      throw this.clash({ kind: 'changed' });
    }
    const theirTitle = theirs.title.trim();
    if (
      titleIsMine &&
      ![base.title.trim(), ...titles, title, this.memory.seenTitle].includes(
        theirTitle
      )
    ) {
      this.memory.seenTitle = theirTitle;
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
    const settle = this.sending({
      ...(change.title !== undefined && { title }),
      ...(change.content && { body }),
    });
    try {
      return await api.update(workspaceId, id, change, this.life.signal);
    } catch (error) {
      settle(error);
      throw error;
    }
  }

  /**
   * Remembers what is on its way, also when the form is cut off meanwhile. The
   * answer forgets it again and is true when nothing can have been saved.
   */
  private sending(draft: Partial<NoteDraft>): (error: unknown) => boolean {
    this.memory.sent.push(draft);
    return (error) => {
      const failure = this.failureOf(error);
      if (failure === 'unconfirmed' || failure === 'stopped') return false;
      this.memory.sent = this.memory.sent.filter((item) => item !== draft);
      return true;
    };
  }

  private confirmed(note: Note): void {
    // Without a base the next save looks for the note instead of changing it.
    if (this.options.api.offers.change) this.memory.base = note;
    this.memory.sent = [];
    this.memory.seenTitle = null;
    this.memory.seenText = false;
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
    const notes = await readNotes(api, workspaceId, this.life.signal, id);
    return notes.find((note) => note.id === id);
  }

  private patch(change: Partial<NoteFormState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}
