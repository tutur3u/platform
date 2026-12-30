import type { Note, NotesService } from '../data/notes-api';
import {
  RequestError,
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import {
  asNewNote,
  NoteFormController,
  type UnsavedNote,
} from './note-form-controller';
import { newestOfEach, readNotes, sameNote } from './notes-read';
import { Store } from './store';
import type { LoadState } from './tasks-controller';
import type { DraftPlace } from './unsaved-drafts';

export interface NotesState {
  readonly load: LoadState;
  readonly failure: RequestFailure | null;
  /** Null until the notes were read once; the archived ones are among them. */
  readonly notes: readonly Note[] | null;
  readonly openId: string | null;
  readonly form: NoteFormController | null;
}

const FRESH_MS = 60_000;

/** One person's notes in one workspace. */
export class NotesController extends Store<NotesState> {
  private life = new AbortController();
  private run = new AbortController();
  private readAt = -Infinity;

  constructor(
    private readonly workspaceId: string,
    private readonly api: NotesService,
    private readonly newId: () => string,
    private readonly onSessionEnded: () => void,
    private readonly drafts: DraftPlace<UnsavedNote>
  ) {
    super({
      load: 'loading',
      failure: null,
      notes: null,
      openId: null,
      form: null,
    });
  }

  /** Before the first `refresh`. Opens the form again that was cut off. */
  start(): void {
    this.life = new AbortController();
    const unsaved = this.drafts.read();
    if (!unsaved) return;
    const asItWas = !unsaved.note || this.api.offers.change;
    this.showForm(unsaved.note, asItWas ? unsaved : asNewNote(unsaved));
  }

  /** Stops every request; an answer that is still on its way is dropped. */
  readonly dispose = (): void => {
    this.life.abort();
    this.run.abort();
    this.getSnapshot().form?.dispose();
  };

  readonly openNote = (id: string): void => this.patch({ openId: id });

  readonly closeNote = (): void => this.patch({ openId: null });

  /** Writes a new note, or changes `note` where that is offered. */
  readonly openForm = (note: Note | null): void => {
    if (!note || this.api.offers.change) this.showForm(note, null);
  };

  private showForm(note: Note | null, unsaved: UnsavedNote | null): void {
    this.getSnapshot().form?.dispose();
    const form = new NoteFormController({
      workspaceId: this.workspaceId,
      note,
      unsaved,
      drafts: this.drafts,
      onSessionEnded: this.onSessionEnded,
      api: this.api,
      newId: this.newId,
      onSaved: (saved) => {
        this.show(saved);
        this.openNote(saved.id);
      },
    });
    this.patch({ form });
  }

  /** Also after an unconfirmed save: the list then shows what became of it. */
  readonly closeForm = (): void => {
    const { form } = this.getSnapshot();
    if (!form) return;
    form.dispose();
    this.drafts.drop();
    this.patch({ form: null });
    if (form.needsReload) void this.refresh();
  };

  /** Null once the server confirmed it. */
  readonly setArchived = (
    { id }: Note,
    archived: boolean
  ): Promise<RequestFailure | null> =>
    this.write(async (signal) => {
      this.show(
        await this.api.update(this.workspaceId, id, { archived }, signal)
      );
    });

  /**
   * Null once the note is gone. `conflict` when it is not `note`, which is what
   * the person saw when they asked: deleting cannot be undone.
   */
  readonly remove = (note: Note): Promise<RequestFailure | null> =>
    this.write(async (signal) => {
      const { api, workspaceId } = this;
      const notes = await readNotes(api, workspaceId, signal, note.id);
      const current = notes.find(({ id }) => id === note.id);
      if (current && !sameNote(current, note)) {
        this.replace(notes);
        throw new RequestError('conflict');
      }
      if (current) await api.remove(workspaceId, note.id, signal);
      if (this.getSnapshot().openId === note.id) this.closeNote();
      this.replace(notes.filter(({ id }) => id !== note.id));
    });

  /** Reading all notes again so soon would show little new. */
  readonly isFresh = (): boolean => Date.now() - this.readAt < FRESH_MS;

  /** The server has no route for one note, so this reads all of them. */
  readonly refresh = async (): Promise<void> => {
    if (this.life.signal.aborted) return;
    this.run.abort();
    const run = (this.run = new AbortController());
    this.patch({ load: 'loading' });
    const { openId, notes: shown } = this.getSnapshot();
    try {
      const notes = await readNotes(
        this.api,
        this.workspaceId,
        run.signal,
        shown?.some(({ id }) => id === openId) ? openId : null
      );
      if (run.signal.aborted) return;
      this.readAt = Date.now();
      this.patch({
        load: 'ready',
        failure: null,
        notes,
      });
    } catch (error) {
      const failure = requestFailureOf(error, run.signal);
      run.abort();
      this.readAt = -Infinity;
      if (failure === 'stopped') return;
      this.patch({
        load: 'failed',
        failure,
        // Nothing the server no longer shows to this person stays on screen.
        ...(failure === 'forbidden' && { notes: null, openId: null }),
      });
      if (failure === 'signInAgain') this.onSessionEnded();
    }
  };

  private async write(
    run: (signal: AbortSignal) => Promise<void>
  ): Promise<RequestFailure | null> {
    const { signal } = this.life;
    try {
      await run(signal);
      return null;
    } catch (error) {
      const failure = requestFailureOf(error, signal);
      if (failure === 'signInAgain') this.onSessionEnded();
      // The list then shows what became of it.
      if (failure === 'unconfirmed' || failure === 'gone') void this.refresh();
      return failure;
    }
  }

  /** A note the server just confirmed. */
  private show(note: Note): void {
    const others = this.getSnapshot().notes ?? [];
    this.replace(
      newestOfEach([...others.filter(({ id }) => id !== note.id), note])
    );
  }

  /** Newer than what a load that is still running will say. */
  private replace(notes: readonly Note[]): void {
    this.run.abort();
    this.patch({ load: 'ready', failure: null, notes });
  }

  private patch(change: Partial<NotesState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}
