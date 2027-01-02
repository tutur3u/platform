import { type ClassDay, isClosed, type Question } from '../data/class-day';
import {
  type Answer,
  type Answers,
  type FileKind,
  fileKinds,
  type HandedFile,
  isEmpty,
  type Missing,
  missingParts,
  noAnswer,
  type PickedFile,
  refusalOf,
  tidy,
} from '../data/hand-in';
import { ApiError, type ApiFailure, type ParentApi } from '../data/parent-api';
import { Store } from './store';

export type HomeworkWrites = Pick<
  ParentApi,
  'saveHomework' | 'sendHomeworkFile'
>;

/** A file on its way to the center. */
export type Sending = {
  id: string;
  /** When it was chosen, among this work's files. */
  turn: number;
  itemId: string;
  kind: FileKind;
  file: PickedFile;
  /** From 0 to 1. */
  part: number;
  failure: ApiFailure | null;
};

export type WorkState = {
  answers: Answers;
  /** Every file this work can name, by ID. */
  files: ReadonlyMap<string, HandedFile>;
  sending: Sending[];
  submittedAt: Date | null;
  /** Something differs from what was handed in. */
  edited: boolean;
  handingIn: boolean;
  /** Why the last save failed; the answers stay on the page. */
  failure: ApiFailure | null;
};

/** Text is saved once the typing pauses. */
const PAUSE_MS = 1200;

const same = (a: Answers, b: Answers | null) =>
  isEmpty(a) === isEmpty(b ?? {}) &&
  Object.entries(tidy(a)).every(([id, { files, text }]) => {
    const other = b?.[id] ?? noAnswer;
    return other.text === text && other.files.join() === files.join();
  }) &&
  Object.keys(tidy(b ?? {})).every((id) => tidy(a)[id]);

/** What the questions still ask for, after the teacher changed them. */
function fitting(day: ClassDay, stored: Answers): Answers {
  const kinds = new Map(day.files.map(({ id, kind }) => [id, kind]));
  return Object.fromEntries(
    day.homework.flatMap(({ handIn, id }) => {
      const closed = isClosed(day, id);
      const answer = (closed ? day.answers : stored)?.[id];
      if (!handIn || !answer) return [];
      if (closed) return [[id, answer]];
      const files = fileKinds.flatMap((kind) =>
        answer.files
          .filter((file) => kinds.get(file) === kind)
          .slice(0, handIn.files[kind]?.max ?? 0)
      );
      return [[id, { files, text: handIn.text ? answer.text : '' }]];
    })
  );
}

/**
 * The child's answers to one homework. It saves itself while the parent works,
 * and goes on sending files when another page is opened.
 */
export class HomeworkWork extends Store<WorkState> {
  private version: number;
  /** What was last handed in. */
  private handed: Answers | null;
  /** The answers changed since the last save began. */
  private unsaved = false;
  private saving: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly abort = new AbortController();
  private count = 0;
  /** When each file sent from this page was chosen, by file ID. */
  private readonly turns = new Map<string, number>();

  constructor(
    readonly day: ClassDay,
    private readonly api: HomeworkWrites,
    private readonly childId: string,
    private readonly on: {
      handedIn: (at: Date) => void;
      sessionLost: () => void;
    }
  ) {
    const answers = fitting(day, day.draft ?? day.answers ?? {});
    super({
      answers,
      files: new Map(day.files.map((file) => [file.id, file])),
      sending: [],
      submittedAt: day.submittedAt,
      edited: !same(answers, day.answers),
      handingIn: false,
      failure: null,
    });
    this.version = day.version;
    this.handed = day.answers;
  }

  /** Leaving now would lose something, or start it again. */
  get busy(): boolean {
    const { handingIn, sending } = this.getSnapshot();
    if (this.abort.signal.aborted) return false;
    return (
      this.unsaved ||
      this.saving !== null ||
      handingIn ||
      sending.some(({ failure }) => !failure)
    );
  }

  get missing(): Missing[] {
    const { answers, files } = this.getSnapshot();
    return missingParts(
      // Questions keep their numbers; closed ones ask for nothing.
      this.day.homework.map(({ handIn, id }) => ({
        id,
        handIn: isClosed(this.day, id) ? null : handIn,
      })),
      answers,
      (id) => files.get(id)?.kind
    );
  }

  /** Everything asked for is here, and differs from what was handed in. */
  get ready(): boolean {
    const { answers, edited, handingIn, sending, submittedAt } =
      this.getSnapshot();
    const open = Object.entries(answers).filter(
      ([id]) => !isClosed(this.day, id)
    );
    return (
      (edited || submittedAt === null) &&
      !handingIn &&
      sending.length === 0 &&
      this.missing.length === 0 &&
      !isEmpty(Object.fromEntries(open))
    );
  }

  /** How many more files of this kind the question takes. */
  room({ handIn, id }: Question, kind: FileKind): number {
    const { answers, files, sending } = this.getSnapshot();
    const held = (answers[id] ?? noAnswer).files.filter(
      (file) => files.get(file)?.kind === kind
    ).length;
    const coming = sending.filter(
      (item) => item.itemId === id && item.kind === kind
    ).length;
    return Math.max(0, (handIn?.files[kind]?.max ?? 0) - held - coming);
  }

  readonly write = (itemId: string, text: string): void => {
    this.change(itemId, (answer) => ({ ...answer, text }));
    this.saveSoon(PAUSE_MS);
  };

  /** Starts sending, and answers why the first refused file was left out. */
  readonly add = (
    question: Question,
    kind: FileKind,
    picked: PickedFile[]
  ): ReturnType<typeof refusalOf> => {
    const ask = question.handIn?.files[kind];
    if (!ask || this.abort.signal.aborted) return null;
    const refusals = picked.map((file) => refusalOf(kind, ask, file));
    const added = picked
      .filter((_, index) => !refusals[index])
      .slice(0, this.room(question, kind))
      .map((file): Sending => ({
        id: `sending-${++this.count}`,
        turn: this.count,
        itemId: question.id,
        kind,
        file,
        part: 0,
        failure: null,
      }));
    this.patch({ sending: [...this.getSnapshot().sending, ...added] });
    for (const item of added) void this.send(item);
    return refusals.find(Boolean) ?? null;
  };

  readonly retry = (item: Sending): void => {
    this.patchSending(item.id, { failure: null, part: 0 });
    void this.send(item);
  };

  /** Takes a file off the page, whether it has arrived or not. */
  readonly remove = (itemId: string, fileId: string): void => {
    const { sending } = this.getSnapshot();
    if (sending.some(({ id }) => id === fileId)) {
      this.patch({ sending: sending.filter(({ id }) => id !== fileId) });
      return;
    }
    this.change(itemId, (answer) => ({
      ...answer,
      files: answer.files.filter((id) => id !== fileId),
    }));
    this.saveSoon();
  };

  /** Hands the work in, once everything typed and sent is part of it. */
  readonly handIn = async (): Promise<void> => {
    if (!this.ready) return;
    this.patch({ handingIn: true, failure: null });
    await this.save(true);
    this.patch({ handingIn: false });
  };

  /** Saves what is not saved yet. */
  readonly flush = (): Promise<void> => this.save(false);

  /** Stops everything, for a parent who signed out. */
  dispose(): void {
    this.abort.abort();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unsaved = false;
  }

  private change(itemId: string, edit: (answer: Answer) => Answer): void {
    const { answers: before } = this.getSnapshot();
    const answers = { ...before, [itemId]: edit(before[itemId] ?? noAnswer) };
    this.unsaved = true;
    this.patch({ answers, edited: !same(answers, this.handed) });
  }

  private saveSoon(delay = 0): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), delay);
  }

  private save(submit: boolean): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // One at a time, because each save names the one before it.
    const run = (this.saving ?? Promise.resolve())
      .then(() => (submit || this.unsaved ? this.put(submit) : undefined))
      .finally(() => {
        if (this.saving === run) this.saving = null;
      });
    this.saving = run;
    return run;
  }

  private async put(submit: boolean): Promise<void> {
    if (this.abort.signal.aborted) return;
    const answers = tidy(this.getSnapshot().answers);
    this.unsaved = false;
    try {
      const { submittedAt, version } = await this.api.saveHomework(
        this.childId,
        this.day.id,
        { version: this.version, answers, submit }
      );
      if (this.abort.signal.aborted) return;
      this.version = version;
      if (submit) this.handed = answers;
      this.patch({
        submittedAt,
        edited: !same(this.getSnapshot().answers, this.handed),
        failure: null,
      });
      if (submit && submittedAt) this.on.handedIn(submittedAt);
    } catch (error) {
      if (this.abort.signal.aborted) return;
      this.unsaved = true;
      this.fail(error, (failure) => this.patch({ failure }));
    }
  }

  private async send(item: Sending): Promise<void> {
    const { id, itemId, kind, file, turn } = item;
    const waiting = () =>
      this.getSnapshot().sending.some((other) => other.id === id);
    try {
      const sent = await this.api.sendHomeworkFile(
        this.childId,
        this.day.id,
        { itemId, kind },
        file,
        (part) => this.patchSending(id, { part }),
        this.abort.signal
      );
      if (this.abort.signal.aborted || !waiting()) return;
      const { files, sending } = this.getSnapshot();
      this.patch({
        // The phone's own copy shows at once.
        files: new Map(files).set(sent.id, { ...sent, url: file.uri }),
        sending: sending.filter((other) => other.id !== id),
      });
      this.turns.set(sent.id, turn);
      // Small files arrive first, but pages stay in the order they were chosen.
      this.change(itemId, (answer) => {
        const later = answer.files.findIndex(
          (other) => (this.turns.get(other) ?? 0) > turn
        );
        const at = later < 0 ? answer.files.length : later;
        const { files: held } = answer;
        return {
          ...answer,
          files: [...held.slice(0, at), sent.id, ...held.slice(at)],
        };
      });
      this.saveSoon();
    } catch (error) {
      if (this.abort.signal.aborted || !waiting()) return;
      this.fail(error, (failure) => this.patchSending(id, { failure }));
    }
  }

  private fail(error: unknown, show: (failure: ApiFailure) => void): void {
    const failure = error instanceof ApiError ? error.failure : 'malformed';
    if (failure === 'unauthenticated') this.on.sessionLost();
    else show(failure);
  }

  private patchSending(id: string, change: Partial<Sending>): void {
    this.patch({
      sending: this.getSnapshot().sending.map((item) =>
        item.id === id ? { ...item, ...change } : item
      ),
    });
  }

  private patch(change: Partial<WorkState>): void {
    if (!this.abort.signal.aborted) {
      this.set({ ...this.getSnapshot(), ...change });
    }
  }
}
