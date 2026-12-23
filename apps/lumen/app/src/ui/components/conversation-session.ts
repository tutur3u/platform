import type { QueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { ActivityStep, ChatDetail, ChatObservation, ChatStreamEvent, ChatTurn, ThinkingMode } from '../../chat/types';
import type { PageRef } from '../../chat-page/types';
import type { AskChoice } from '../../generate/chosen-model';
import { ApiError, apiStream } from '../api';
import type { PicturesTo } from '../../chat-files/types';
import { type ChatFile, filesPage, saveFiles, withoutRecords } from '../chat-files';
import { chatQuery, emptyDraft, recoverStaleSend, type ComposerState } from '../chat-api';
import { setupQuery } from '../guide-api';
import { keepChat, releaseChat } from '../lib/chat-kept';
import type { Progress } from '../lib/step-rows';
import { wasTyped } from '../lib/typed-text';
import { settingsQuery } from '../settings-api';
import type { Draft } from './chat-composer';
import type { FailedMessage, OutgoingMessage } from './conversation-pending';
import { splitQuestion } from './conversation-text';

/** What is sent, and where its words came from: the composer, a stored turn again, or a message that failed. */
export interface Submission {
  /** Names the message while it is on its way or has failed. */
  id?: string;
  question: string;
  /** The record these words were saved as, before they were asked instead. */
  record?: string;
  replace?: string;
  provider: string;
  model: string;
  /** What Ask was set to when this was sent. The question can wait, and a model given up meanwhile gets nothing. */
  chosen?: AskChoice;
  thinking: ThinkingMode;
  locale: string;
  observed: ChatObservation;
  /** The page behind the small window, as its chip showed it. The Chat page has none. */
  page?: PageRef;
  /** They take the place of the page. Those that are not in Library yet are saved first, once it is this question's turn. */
  files?: ChatFile[];
  /** Who gets the pictures among them, as the person read it above Send. */
  pictures?: PicturesTo;
  /** Throws when this must not go to its model any more. Asked right before every try, so also after waiting for another chat. */
  check?: () => Promise<AskChoice | void>;
  from: { kind: 'draft' } | { kind: 'turn' } | { kind: 'failed'; id: string };
}

export type Outcome = { state: 'done' } | { state: 'stale' | 'failed'; error?: unknown };

export interface SessionState {
  composer: ComposerState;
  /** The question on its way. Its reply grows in `message`, which the page does not follow. */
  outgoing?: OutgoingMessage;
  /** Another chat is being answered; Lumen writes one reply at a time. */
  waiting?: boolean;
  /** The stored reply. The outgoing message stays until the thread shows this very version. */
  reply?: Pick<ChatTurn, 'id' | 'createdAt'>;
  /** The reply that finished in this visit, or while nobody was looking. */
  freshTurnId?: string;
  /** How often a record was deleted for good meanwhile, for a page that holds words of its own. */
  erasures?: number;
}

type Later = (run: () => void, ms: number) => unknown;
interface Io { stream: typeof apiStream; pause: (ms: number, signal: AbortSignal) => Promise<void> }

/** Words arrive far faster than they can be read. Longer replies cost more to lay out, so they wait a little longer. */
export const pace = (length: number) => Math.min(160, 48 + length / 100);

const until = <T>(ready: Promise<T>, signal: AbortSignal) => new Promise<T>((resolve, reject) => {
  const stop = () => reject(new ApiError('cancelled'));
  ready.then((value) => { signal.removeEventListener('abort', stop); resolve(value); },
    (error) => { signal.removeEventListener('abort', stop); reject(error); });
  if (signal.aborted) return stop();
  signal.addEventListener('abort', stop, { once: true });
});
const io: Io = { stream: apiStream, pause: (ms, signal) => until(new Promise((resolve) => setTimeout(resolve, ms)), signal) };

/** Sent stays in sight for this long before Read, also when a model begins at once. */
export const SENT_SHOWN = 700;

/** A reply that was just stopped can hold Lumen's one place for a moment. */
const BUSY_TRIES = 5;

let line: Promise<void> | undefined;
/** Replies are asked for one after another, in the order they were sent. */
function takePlace() {
  const before = line;
  let open!: () => void;
  const mine = new Promise<void>((resolve) => { open = resolve; });
  line = mine;
  const free = () => { open(); if (line === mine) line = undefined; };
  return { before, leave: () => { if (before) void before.then(free); else free(); } };
}

const sessions = new Map<string, ChatSession>();
const onAnswering = new Set<() => void>();
export interface Answering { id: string; question: string; draft: boolean }
let answering: Answering[] = [];
function announceAnswering() {
  answering = [...sessions.values()].flatMap((session) => session.answering ?? []);
  for (const listener of onAnswering) listener();
}

/**
 * One chat's unsent words, failed messages and the reply being written. It outlives the page, so
 * looking at another chat or page neither stops a reply nor loses a word. Memory only: never stored.
 */
export class ChatSession {
  private state: SessionState;
  private controller?: AbortController;
  private live?: OutgoingMessage;
  private shown?: OutgoingMessage;
  private pending = false;
  private draft = false;
  private began = 0;
  private sentAt = 0;
  /** The question whose Read was noticed, so it is noticed once. */
  private noticed?: AbortController;
  /** A record was deleted for good while this reply was written. */
  private wiped = false;
  /** That record was the question itself, so nothing of it comes back. */
  private lost = false;
  private readonly viewers = new Set<() => void>();
  private readonly readers = new Set<() => void>();

  constructor(readonly id: string, words = '', private readonly later: Later = (run, ms) => setTimeout(run, ms), files: readonly ChatFile[] = []) {
    this.state = { composer: { draft: { text: words, ...(files.length ? { files: [...files] } : {}) }, failures: [] } };
  }

  get busy() { return Boolean(this.controller); }
  get viewed() { return this.viewers.size > 0; }
  get answering(): Answering | undefined {
    return this.controller && this.live ? { id: this.id, question: this.live.question, draft: this.draft } : undefined;
  }
  /** When the first word arrived, so a speed shown later still counts from there. */
  get startedAt() { return this.began || undefined; }

  readonly read = () => this.state;
  readonly watch = (listener: () => void) => {
    sessions.set(this.id, this);
    this.viewers.add(listener);
    if (!this.busy) releaseChat(this.id);
    return () => { this.viewers.delete(listener); if (!this.viewed) this.leave(); };
  };

  /** The message with the words so far, a few times a second whatever the speed of the model. */
  readonly message = () => this.shown;
  readonly watchReply = (listener: () => void) => {
    this.readers.add(listener);
    return () => { this.readers.delete(listener); };
  };

  private update(change: Partial<SessionState>) {
    this.state = { ...this.state, ...change };
    for (const listener of [...this.viewers]) listener();
  }

  private flush = () => {
    this.pending = false;
    if (this.shown === this.live) return;
    this.shown = this.live;
    for (const listener of [...this.readers]) listener();
  };

  private grow(change: Partial<OutgoingMessage>) {
    if (!this.live) return;
    this.live = { ...this.live, ...change };
    if (this.pending) return;
    this.pending = true;
    this.later(this.flush, pace(this.live.text.length));
  }

  compose(change: (composer: ComposerState) => ComposerState) {
    this.update({ composer: change(this.state.composer) });
  }

  stop() { this.controller?.abort(); }

  /** The thread shows the stored reply, so the message that stood in for it can go. */
  settle() {
    this.live = this.shown = undefined;
    this.update({ outgoing: undefined, reply: undefined, waiting: undefined });
  }

  /** Whether something typed or dictated was not sent, or was set aside for an earlier question. A question that failed was sent. */
  get drafting() {
    const { draft, aside } = this.state.composer;
    return Boolean(draft.text.trim() || aside?.text.trim() || draft.files?.length || aside?.files?.length);
  }

  /** Words that exist nowhere else: the draft, what it set aside, and questions without a reply. */
  words() {
    const { composer: { draft, aside, failures }, outgoing } = this.state;
    return [draft.text, aside?.text, ...failures.map((item) => item.question), outgoing?.question]
      .map((text) => text?.trim()).filter(Boolean).join('\n\n');
  }

  /** The files that belong to those words. */
  files() {
    const { composer: { draft, aside, failures }, outgoing } = this.state;
    return [...new Set([draft, aside, ...failures, outgoing].flatMap((item) => item?.files ?? []))];
  }

  drop() {
    this.stop();
    if (sessions.get(this.id) === this) sessions.delete(this.id);
    releaseChat(this.id);
    announceAnswering();
  }

  /**
   * After a record was deleted for good. A quote or the start of a failed reply can repeat it in any words, so they go
   * from every chat. What the person was writing stays, unless this chat was deleted as well or the words were the record.
   */
  forgetErased(deleted: boolean, records: readonly string[]) {
    this.update({ erasures: (this.state.erasures ?? 0) + 1 });
    const own = (draft: Draft): Draft => ({ ...draft, quote: undefined, files: withoutRecords(draft.files, records) });
    if (deleted) {
      this.wiped = true;
      this.drop();
      this.live = this.shown = undefined;
      return this.update({ composer: { draft: { text: '' }, failures: [] }, outgoing: undefined, reply: undefined, waiting: undefined });
    }
    this.compose(({ draft, aside }) => ({ draft: own(draft), aside: aside && own(aside), failures: [] }));
    // Lumen no longer stores a reply that began before the deletion.
    if (this.busy) {
      const record = this.live?.record;
      this.lost = Boolean(record && records.includes(record));
      if (this.lost) {
        this.live = this.shown = undefined;
        this.update({ outgoing: undefined });
      }
      this.wiped = true;
      this.stop();
    }
    else if (this.state.outgoing) this.settle();
    if (!this.viewed) this.leave();
  }

  private leave() {
    if (this.busy) return;
    this.state = { ...this.state, freshTurnId: undefined };
    const { draft, aside, failures } = this.state.composer;
    if (!draft.text && !draft.quote && !draft.editing && !draft.files?.length && !aside && !failures.length && sessions.get(this.id) === this) sessions.delete(this.id);
  }

  async send(client: QueryClient, submission: Submission, { stream, pause }: Io = io): Promise<Outcome | undefined> {
    // Checked here and not in the page: two presses in one frame, or two pages, still send once.
    if (this.controller) return undefined;
    const controller = this.controller = new AbortController();
    const { signal } = controller;
    const { from, observed, question, replace, provider, model } = submission;
    const { composer } = this.state;
    this.draft = !observed.latest;
    this.began = 0;
    this.wiped = this.lost = false;
    const record = submission.record ?? (from.kind === 'failed' ? composer.failures.find((item) => item.id === from.id)?.record : undefined);
    const message: OutgoingMessage = { id: submission.id ?? crypto.randomUUID(), question, record, replace, provider, model, mode: submission.thinking, phase: 'sending', text: '', ...(submission.files?.length ? { files: submission.files } : {}) };
    this.live = this.shown = message;
    keepChat(this.id, this.draft);
    this.update({
      outgoing: message, reply: undefined, freshTurnId: undefined, waiting: false,
      composer: from.kind === 'draft' ? emptyDraft(composer)
        : from.kind === 'failed' ? { ...composer, failures: composer.failures.filter((item) => item.id !== from.id) } : composer,
    });
    announceAnswering();
    const place = takePlace();
    const { queryKey } = chatQuery(this.id);
    try {
      if (place.before) {
        this.update({ waiting: true });
        await until(place.before, signal);
        this.update({ waiting: false });
      }
      if (submission.files?.length) {
        // Nothing is saved for a question whose model is gone already.
        await submission.check?.();
        await until(saveFiles(client, submission.files, submission.locale, signal), signal);
      }
      const detail = await this.receive({ ...submission, page: filesPage(submission.files ?? []) ?? submission.page }, signal, stream, pause);
      // A refetch that began before the reply was stored would put the old thread back.
      await client.cancelQueries({ queryKey });
      client.setQueryData<ChatDetail>(queryKey, (cached) => cached ? detail : undefined);
      this.finish(detail);
      for (const key of [['chats'], ['usage'], setupQuery.queryKey]) void client.invalidateQueries({ queryKey: key });
      return { state: 'done' };
    } catch (error) {
      const { wiped, lost } = this;
      const words = splitQuestion(question).text;
      const failed: FailedMessage = wiped ? { ...message, question: words, files: message.files?.filter(({ record }) => !record), phase: this.live?.phase ?? 'sending' }
        : { ...(this.live ?? message), ...(this.live?.progress && { progress: { ...this.live.progress, ended: performance.now() } }), error: signal.aborted ? undefined : error };
      const stale = error instanceof ApiError && ['chat_stale', 'chat_studio_stale'].includes(error.code);
      const { composer: now } = this.state;
      this.live = this.shown = undefined;
      this.update({
        outgoing: undefined, waiting: undefined,
        composer: !stale && !wiped ? { ...now, failures: [...now.failures, failed] }
          : from.kind === 'turn' || lost ? now : recoverStaleSend(now, from.kind !== 'draft' ? undefined : wiped ? { text: words, files: failed.files } : composer.draft, failed),
      });
      // Ask was changed elsewhere, so this page shows the old model until it reads the settings again.
      if (error instanceof ApiError && ['suggest_no_model', 'suggest_model_changed', 'answer_turned_off', 'reply_stopped'].includes(error.code)) void client.invalidateQueries({ queryKey: settingsQuery.queryKey });
      if (stale) for (const key of [['studio', 'chat', this.id], ['chats'], queryKey, ['usage']]) void client.invalidateQueries({ queryKey: key });
      place.leave();
      this.release(controller);
      if (!stale && failed.phase !== 'sending' && await this.stored(client, submission, failed)) return { state: 'done' };
      return { state: stale ? 'stale' : 'failed', error: failed.error };
    } finally {
      place.leave();
      this.release(controller);
    }
  }

  private release(controller: AbortController) {
    if (this.controller !== controller) return;
    this.controller = undefined;
    if (this.viewed) releaseChat(this.id);
    announceAnswering();
  }

  private finish(detail: ChatDetail) {
    const turn = detail.turns.at(-1);
    this.draft = false;
    if (this.busy) keepChat(this.id, false);
    this.flush();
    this.update({ reply: turn && { id: turn.id, createdAt: turn.createdAt }, freshTurnId: turn?.id });
    if (!this.viewed) this.settle();
  }

  private async receive(submission: Submission, signal: AbortSignal, stream: Io['stream'], pause: Io['pause']) {
    const { question, replace, provider, model, thinking, locale, observed, page, pictures, check } = submission;
    for (let tries = 1; ; tries++) {
      const chosen = check ? await until(check(), signal) : submission.chosen;
      let detail: ChatDetail | undefined;
      let steps: ActivityStep[] = [];
      let at: number[] = [];
      try {
        await stream<ChatStreamEvent>(`/api/chat/${this.id}/send`, {
          body: { question, thinking, provider, model, chosen, locale, replace, observed, page, pictures, typed: wasTyped(splitQuestion(question).text) }, signal,
          // The server answers the request before the model replies, which is what makes it sent.
          fetch: (async (...input: Parameters<typeof fetch>) => {
            const response = await fetch(...input);
            if (response.ok && !signal.aborted) this.sent();
            return response;
          }) as typeof fetch,
          onEvent: (event) => {
            if (detail || signal.aborted) return;
            if (event.type === 'done') { detail = event.detail; return; }
            if (event.type === 'read' || event.type === 'delta' || event.type === 'thinking') this.reachedModel();
            if (event.type === 'step') this.grow({ steps: steps = [...steps, event.step], progress: this.seen({ at: at = [...at, performance.now()] }) });
            else if (event.type === 'now') this.grow({ progress: this.seen({ ...(event.now && { now: event.now }), ...(event.places && { places: event.places }) }) });
            else if (event.type === 'read') this.grow({ progress: this.seen({ read: this.live?.progress?.read ?? performance.now() }) });
            else if (event.type === 'delta') {
              this.began ||= performance.now();
              const thinking = this.live?.thinking;
              const word = this.live?.progress?.word ?? (event.text.trim() ? performance.now() : undefined);
              this.grow({ text: (this.live?.text ?? '') + event.text, progress: this.seen({ word }),
                ...(thinking && !thinking.until && event.text.trim() ? { thinking: { ...thinking, until: performance.now() } } : {}) });
            } else if (event.type === 'thinking') {
              const { text = '', since = performance.now(), until } = this.live?.thinking ?? {};
              this.grow({ thinking: { text: text + event.text, kind: event.kind, since, until } });
            }
          },
        });
        if (!detail) throw new ApiError('offline');
        return detail;
      } catch (error) {
        // The reply is stored once it is announced, even if the connection drops right after.
        if (detail) return detail;
        if (!(error instanceof ApiError && error.code === 'generation_busy') || signal.aborted || tries >= BUSY_TRIES) throw error;
        await pause(tries * 300, signal);
      }
    }
  }

  /** What the page has seen of the reply so far, with `change`. */
  private seen(change: Partial<Progress>): Progress {
    return { ...(this.live?.progress ?? { began: performance.now(), at: [] }), ...change };
  }

  private sent() {
    if (!this.live || this.live.phase !== 'sending') return;
    this.sentAt = performance.now();
    this.live = { ...this.live, phase: 'sent', progress: this.seen({}) };
    this.flush();
    this.update({ outgoing: this.live });
  }

  /** The model has the question. A question that was stopped or failed in the meantime never says so. */
  private reachedModel() {
    const { controller } = this;
    if (this.noticed === controller) return;
    this.noticed = controller;
    this.later(() => {
      if (this.controller !== controller || controller?.signal.aborted || this.live?.phase !== 'sent') return;
      this.live = { ...this.live, phase: 'read' };
      this.flush();
    }, Math.max(0, SENT_SHOWN - (performance.now() - this.sentAt)));
  }

  /** Stopping or losing the connection at the last moment can leave the whole reply stored. Then it is shown, not offered again. */
  private async stored(client: QueryClient, { question, observed }: Submission, failed: FailedMessage) {
    const query = chatQuery(this.id);
    await client.cancelQueries({ queryKey: query.queryKey });
    const detail = await client.fetchQuery({ ...query, staleTime: 0, retry: false }).catch(() => undefined);
    const last = detail?.turns.at(-1);
    if (!last || last.createdAt === observed.latest?.createdAt || last.question !== question) return false;
    this.compose((composer) => ({ ...composer, failures: composer.failures.filter((item) => item !== failed) }));
    this.update({ freshTurnId: last.id });
    void client.invalidateQueries({ queryKey: ['chats'] });
    return true;
  }
}

/** The session of a chat; `words` and `files` start the message of a new one. */
export function chatSession(id: string, words?: string, files?: readonly ChatFile[]) {
  let session = sessions.get(id);
  if (!session) sessions.set(id, session = new ChatSession(id, words, undefined, files));
  return session;
}

export const heldSession = (id: string) => sessions.get(id);

export function useChatSession(id: string, words?: string, files?: readonly ChatFile[]) {
  const [session] = useState(() => chatSession(id, words, files));
  return [session, useSyncExternalStore(session.watch, session.read)] as const;
}

/**
 * The message being answered, until the thread holds its stored reply, so neither is missing for a frame.
 * A regenerated reply keeps its ID, so its time tells it from the one it replaced.
 */
export function useOutgoing(session: ChatSession | undefined, { outgoing, reply }: SessionState, turns: readonly ChatTurn[]) {
  const active = reply && turns.some((turn) => turn.id === reply.id && turn.createdAt === reply.createdAt) ? undefined : outgoing;
  // Retire the streaming placeholder permanently when the stored reply takes over.
  useLayoutEffect(() => {
    if (outgoing && !active) session?.settle();
  }, [active, outgoing, session]);
  return active;
}

export const useAnswering = () => useSyncExternalStore((listener) => {
  onAnswering.add(listener);
  return () => { onAnswering.delete(listener); };
}, () => answering);

/** The chat with words that were not sent. They are kept here also while another page is open. */
export const draftedChat = () => [...sessions.values()].find((session) => session.drafting);

/** Words and files left in a new chat that was never sent, for the next one Chat opens by itself. All of them: the box says when they are too long. */
let unsent = '';
let unsentWith: ChatFile[] = [];
export const keepUnsent = (words: string, files: ChatFile[] = []) => { if (words || files.length) [unsent, unsentWith] = [words, files]; };
/** Files that join what waits there already. */
export const keepUnsentFiles = (files: readonly ChatFile[]) => { unsentWith = [...unsentWith, ...files]; };
export const unsentWords = () => unsent;
export const unsentFiles = () => unsentWith;
export const clearUnsent = () => { [unsent, unsentWith] = ['', []]; };

/** Forgets what the chats of this window hold about a record that was deleted for good, and the chats deleted with it. */
export function forgetErasedWords(chats: readonly string[], records: readonly string[] = []) {
  for (const session of [...sessions.values()]) session.forgetErased(chats.includes(session.id), records);
  // Quotes above the words of a new chat.
  unsent = unsent.replace(/^> [^\n]+\n\n/gm, '');
  unsentWith = withoutRecords(unsentWith, records) ?? [];
}
