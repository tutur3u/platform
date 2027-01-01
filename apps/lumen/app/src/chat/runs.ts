import { LumenError } from '../errors';
import type { AskPick } from '../chat-asks/types';
import { asOneWork } from '../net/offline';
import { NoAnswer, type Spent } from '../usage/no-answer';
import type { ActivityStep, AnswerSoFar, ChatDetail, ChatObservation, ChatStreamEvent, RunningAnswer, SentAlong, ThinkingMode } from './types';

/** Answers of a chat that are written at the same time. A model on this computer has room for one. */
export const AT_ONCE = { local: 1, online: 3 } as const;
/** Everything on its way or waiting. More than a person asks by hand. */
const MOST = 24;
/** Answers nobody has read yet, by chat. Only the note goes; the answer itself is stored. */
const UNREAD = 200;
/** How often a run looks whether a record was deleted for good, so it also ends while no page is open. */
const LOOK_MS = 300;

type Lane = keyof typeof AT_ONCE;
export type RunEvent = ChatStreamEvent | { type: 'error'; code: string; /** What it cost, when it is known that no answer came. */ spent?: Spent };
type Listener = (event: RunEvent) => void;

export interface RunJob {
  chat: string;
  /** Made by the page for each question it sends, so that a stop can name it before Lumen has answered. */
  run: string;
  local: boolean;
  question: string;
  provider: string;
  model: string;
  mode: ThinkingMode;
  replace?: string;
  latest: ChatObservation['latest'];
  /** Nothing of this chat is stored yet. */
  draft: boolean;
  /** The record the question was saved as before. */
  record?: string;
  /** Asked without what was tagged for it before. */
  untagged?: boolean;
  /** What was chosen on the card it answers. */
  answers?: AskPick[];
  /** What was sent with it, for a page that joins. */
  along: () => SentAlong;
  /** What had been deleted for good when the question came. */
  erasures: string;
}

/** Writes the answer and stores it, with every request that takes, such as those after a lookup. It sends and stores nothing once `signal` has ended. */
export type RunWork = (signal: AbortSignal, tell: (event: ChatStreamEvent) => void) => Promise<ChatDetail>;

/** Without what the model searched for, which nobody needs once the answer has ended. */
const withoutWords = ({ lookup, ...step }: ActivityStep): ActivityStep => !lookup ? step
  : { ...step, lookup: { ...lookup, words: undefined, ...(lookup.searches && { searches: lookup.searches.map(({ words: _, ...part }) => part) }) } };

class Run {
  state: RunningAnswer['state'] = 'waiting';
  readonly stop = new AbortController();
  readonly listeners = new Set<Listener>();
  /** When it took its place. The time it waited is not the time of its first step. */
  began = Date.now();
  code?: string;
  spent?: Spent;
  far: Omit<AnswerSoFar, 'age'> = { text: '', steps: [], at: [] };
  constructor(private kept: RunJob) {}

  get job() { return this.kept; }

  get open() { return this.state === 'waiting' || this.state === 'writing'; }

  /** What a page that comes later has to know, kept in one piece instead of every event. */
  note(event: ChatStreamEvent) {
    const ms = Date.now() - this.began;
    const { far } = this;
    if (event.type === 'step') {
      far.steps.push(event.step);
      far.at.push(ms);
      // The model gets what was found and reads again.
      if (event.step.lookup) far.read = undefined;
    } else if (event.type === 'again') {
      // Those words only led to a lookup. A page that joins now must not show them.
      far.text = '';
      far.word = undefined;
      if (far.thinking) far.thinking.until = undefined;
    } else if (event.type === 'now') {
      if (event.now) far.now = event.now;
      if (event.places) far.places = event.places;
      if (event.looking) far.looking = { list: event.looking, after: far.steps.filter(({ lookup }) => lookup).length, since: ms };
    } else if (event.type === 'opening') far.opening = event.text;
    else if (event.type === 'read') far.read ??= ms;
    else if (event.type === 'thinking') {
      far.read ??= ms;
      far.thinking = { since: ms, ...far.thinking, kind: event.kind, text: (far.thinking?.text ?? '') + event.text };
    } else if (event.type === 'delta') {
      far.text += event.text;
      if (!event.text.trim()) return;
      far.word ??= ms;
      if (far.thinking) far.thinking.until ??= ms;
    }
  }

  tell(event: RunEvent) { for (const listener of [...this.listeners]) listener(event); }

  /** The answer is stored. Only the note that it is there stays, without a word of the question. */
  finish() {
    this.state = 'done';
    this.far = { text: '', steps: [], at: [] };
    this.kept = { ...this.kept, question: '', record: undefined };
  }

  listed(): RunningAnswer {
    const { chat, run, question, provider, model, mode, replace, latest, draft, record, untagged, answers } = this.job;
    return { chat, run, state: this.state, question, provider, model, mode, replace, latest, draft, record, untagged, answers };
  }

  joined(): RunEvent {
    return { type: 'joined', waiting: this.state === 'waiting', ...this.job.along(), far: { ...this.far, age: Date.now() - this.began } };
  }
}

/**
 * The answers being written. They belong to Lumen and not to the page that asked: a page only watches, can leave, and can
 * join again. A run ends when it is done, stopped by the person, when its chat or a record is deleted for good, or with
 * its project. Kept in memory only. Joining never asks a model.
 */
export class AnswerRuns {
  private readonly runs = new Map<string, Run>();
  private readonly lines: Record<Lane, { run: Run; go: () => void }[]> = { local: [], online: [] };
  /** Stops that came before their question did. */
  private readonly early = new Set<string>();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;

  /** `exists` tells whether a chat is stored. */
  constructor(private readonly erasures: () => string, private readonly exists: (chat: string) => boolean = () => true) {}

  get busy() { return [...this.runs.values()].some((run) => run.open); }
  active(chat: string) { return this.runs.get(chat)?.open ?? false; }
  /** Whether something of this chat exists only here. */
  holds(chat: string) { const run = this.runs.get(chat); return Boolean(run && run.state !== 'done'); }

  list(): RunningAnswer[] {
    this.look();
    return [...this.runs.values()].map((run) => run.listed());
  }

  /** Begins to write, and answers with what the page that asked is told. The page leaving changes nothing. */
  start(job: RunJob, work: RunWork): Response {
    if (this.closed) throw new LumenError('workspace_deleted', 410);
    if (this.early.delete(job.run)) throw new LumenError('cancelled', 409);
    if (this.active(job.chat) || [...this.runs.values()].filter((run) => run.open).length >= MOST) throw new LumenError('generation_busy', 409);
    const run = new Run(job);
    // The newest is last, and an answer nobody read gives way to the next one of its chat.
    this.runs.delete(job.chat);
    this.runs.set(job.chat, run);
    for (const [chat, { state }] of this.runs) if (this.runs.size > UNREAD && state === 'done') this.runs.delete(chat);
    this.timer ??= setInterval(() => {
      // Not known right now, as when the database is busy. The next look tells, and no word goes out without one.
      try { this.look(); } catch {}
    }, LOOK_MS);
    const response = this.stream(run);
    void this.write(run, work);
    return response;
  }

  /** Everything so far, and then what comes. `undefined` when there is nothing to watch. */
  join(chat: string, id: string | null, stored: () => ChatDetail): Response | undefined {
    this.look();
    const run = this.runs.get(chat);
    if (!run || (id !== null && run.job.run !== id)) return undefined;
    return this.stream(run, run.state === 'done' ? { type: 'done', detail: stored() } : run.joined());
  }

  /** The person stops the answer. Nothing of it is stored from here on. */
  stop(chat: string, id?: string) {
    const run = this.runs.get(chat);
    if (run?.open && (!id || run.job.run === id)) this.end(run, 'cancelled');
    else if (id && run?.job.run !== id) {
      if (this.early.size >= 100) this.early.delete(this.early.values().next().value!);
      this.early.add(id);
    }
  }

  /** The chat is deleted, and what is held of it goes too. */
  drop(chat: string) {
    const run = this.runs.get(chat);
    if (run?.open) this.end(run, 'cancelled');
    this.runs.delete(chat);
  }

  /** The person has seen how it ended. */
  seen(chat: string) { if (!this.active(chat)) this.runs.delete(chat); }

  close() {
    this.closed = true;
    for (const run of [...this.runs.values()]) if (run.open) this.end(run, 'cancelled');
    this.runs.clear();
    clearInterval(this.timer);
  }

  /** An answer may repeat a record that was deleted for good since, in any words, so nothing of it is told any more. */
  private look() {
    // A chat can also go with a record, or because it is old. One that was never stored has only this run.
    for (const [chat, { state, job }] of [...this.runs]) if ((state === 'done' || !job.draft) && !this.exists(chat)) this.drop(chat);
    const kept = [...this.runs.values()].filter((run) => run.state !== 'done');
    if (kept.length) {
      const now = this.erasures();
      for (const run of kept) if (run.job.erasures !== now) this.wipe(run);
    } else {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /** Whether something was deleted for good since. When that is not known right now, the next look tells. */
  private deleted(run: Run) { try { return this.erasures() !== run.job.erasures; } catch { return false; } }

  private wipe(run: Run) {
    if (run.open) this.end(run, 'answer_erased');
    run.far = { text: '', steps: [], at: [] };
    if (this.runs.get(run.job.chat) === run) this.runs.delete(run.job.chat);
  }

  private end(run: Run, code: string, spent?: Spent) {
    if (!run.open) return;
    run.state = 'failed';
    run.code = code;
    run.spent = spent;
    run.far = { ...run.far, steps: run.far.steps.map(withoutWords), looking: undefined };
    // The page that pressed Stop holds the words already.
    if (code === 'cancelled') this.runs.delete(run.job.chat);
    run.stop.abort();
    run.tell({ type: 'error', code, spent });
    run.listeners.clear();
  }

  private async write(run: Run, work: RunWork) {
    const { signal } = run.stop;
    const lane: Lane = run.job.local ? 'local' : 'online';
    const line = this.lines[lane];
    let leave = () => {};
    try {
      const turn = new Promise<void>((go, no) => {
        const place = { run, go };
        line.push(place);
        signal.addEventListener('abort', () => no(new LumenError('cancelled')), { once: true });
        leave = () => {
          if (line.includes(place)) line.splice(line.indexOf(place), 1);
          for (const next of line.slice(0, AT_ONCE[lane])) next.go();
        };
      });
      turn.catch(() => {});
      if (line.length > AT_ONCE[lane]) {
        run.tell({ type: 'waiting', waiting: true });
        await turn;
        run.began = Date.now();
        run.state = 'writing';
        run.tell({ type: 'waiting', waiting: false });
      } else run.state = 'writing';
      const detail = await asOneWork(() => work(signal, (event) => {
        if (!run.open) return;
        if (this.erasures() !== run.job.erasures) return this.wipe(run);
        run.note(event);
        run.tell(event);
      }));
      if (!run.open) return;
      run.finish();
      run.tell({ type: 'done', detail });
      run.listeners.clear();
    } catch (error) {
      if (!run.open) return;
      // The check before a second request can find a deletion for good earlier than the next look does.
      if (this.deleted(run)) this.wipe(run);
      else this.end(run, error instanceof LumenError ? error.code : 'generation_failed', error instanceof NoAnswer ? error.spent : undefined);
    } finally {
      leave();
    }
  }

  private stream(run: Run, first?: RunEvent): Response {
    const encoder = new TextEncoder();
    let listener: Listener | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        listener = (event) => {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          if (event.type !== 'done' && event.type !== 'error') return;
          run.listeners.delete(listener!);
          controller.close();
        };
        if (first) listener(first);
        if (run.open) run.listeners.add(listener);
        else if (first?.type !== 'done') listener({ type: 'error', code: run.code ?? 'generation_failed', spent: run.spent });
      },
      // The page left, was closed or reloaded. The answer goes on.
      cancel: () => { if (listener) run.listeners.delete(listener); },
    });
    return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } });
  }
}
