import type { Note, NotesService } from '../data/notes-api';
import {
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

export interface NotesState {
  readonly load: LoadState;
  readonly failure: RequestFailure | null;
  /** Null until the notes were read once; the archived ones are among them. */
  readonly notes: readonly Note[] | null;
  readonly openId: string | null;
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
    private readonly onSessionEnded: () => void
  ) {
    super({ load: 'loading', failure: null, notes: null, openId: null });
  }

  /** Before the first `refresh`. */
  start(): void {
    this.life = new AbortController();
  }

  /** Stops every request; an answer that is still on its way is dropped. */
  readonly dispose = (): void => {
    this.life.abort();
    this.run.abort();
  };

  readonly openNote = (id: string): void => this.patch({ openId: id });

  readonly closeNote = (): void => this.patch({ openId: null });

  /** Reading all notes again so soon would show little new. */
  readonly isFresh = (): boolean => Date.now() - this.readAt < FRESH_MS;

  /** The server has no route for one note, so this reads all of them. */
  readonly refresh = async (): Promise<void> => {
    if (this.life.signal.aborted) return;
    this.run.abort();
    const run = (this.run = new AbortController());
    this.patch({ load: 'loading' });
    try {
      const read = (archived: boolean) =>
        this.api.list(this.workspaceId, archived, run.signal);
      const [inbox, archive] = await Promise.all([read(false), read(true)]);
      if (run.signal.aborted) return;
      this.readAt = Date.now();
      this.patch({
        load: 'ready',
        failure: null,
        notes: newestOfEach([...inbox, ...archive]),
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

  private patch(change: Partial<NotesState>): void {
    if (this.life.signal.aborted) return;
    this.set({ ...this.getSnapshot(), ...change });
  }
}

/** A note archived between the two reads is in both lists. */
function newestOfEach(notes: readonly Note[]): Note[] {
  const newest = new Map<string, Note>();
  for (const note of notes) {
    const other = newest.get(note.id);
    if (!other || changedAt(note) > changedAt(other)) newest.set(note.id, note);
  }
  return [...newest.values()].sort((a, b) => changedAt(b) - changedAt(a));
}

const changedAt = ({ updatedAt }: Note) => Date.parse(updatedAt) || 0;
