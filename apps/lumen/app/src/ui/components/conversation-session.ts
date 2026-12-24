import type { QueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { ActivityStep, ChatDetail, ChatObservation, ChatStreamEvent, ChatTurn, RunningAnswer, ThinkingMode } from '../../chat/types';
import type { PageRef } from '../../chat-page/types';
import type { ChatTag } from '../../chat-tags/types';
import type { AskChoice } from '../../generate/chosen-model';
import { api, ApiError, apiStream } from '../api';
import type { PicturesTold } from '../../chat-files/types';
import { type ChatFile, filesOf, filesPage, saveFiles, toldRecords, withoutRecords } from '../chat-files';
import { chatQuery, emptyDraft, recoverStaleSend, type ComposerState } from '../chat-api';
import { setupQuery } from '../guide-api';
import { keepChat, releaseChat } from '../lib/chat-kept';
import type { Progress } from '../lib/step-rows';
import { tagsPage } from '../lib/tags-page';
import { wasTyped } from '../lib/typed-text';
import { until } from '../lib/until';
import { settingsQuery } from '../settings-api';
import { AnswerStops } from './answer-stops';
import type { Draft } from './chat-composer';
import type { FailedMessage, OutgoingMessage } from './conversation-pending';
import { QUESTION_LIMIT, splitQuestion } from './conversation-text';
import { afterAdding, lastTurn, unanswered } from './question-added';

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
  /** What the person tagged for it. It takes the place of the page, and the question is not sent without it. */
  tags?: readonly ChatTag[];
  /** It was asked about something tagged before, and is now asked without. */
  untagged?: boolean;
  /** They take the place of the page. Those that are not in Library yet are saved first, once it is this question's turn. */
  files?: ChatFile[];
  /** Who gets the pictures among them, as the person read it above Send. */
  pictures?: PicturesTold;
  /** Throws when this must not go to its model any more. Asked right before every try, so also after waiting for another chat. */
  check?: () => Promise<AskChoice | void>;
  from: { kind: 'draft' } | { kind: 'turn' } | { kind: 'failed'; id: string };
}

export type Outcome = { state: 'done' } | { state: 'stale' | 'failed'; error?: unknown; /** With everything that was written to it on its way. Absent when nothing was. */ question?: string };

export interface SessionState {
  composer: ComposerState;
  /** The question on its way. Its reply grows in `message`, which the page does not follow. */
  outgoing?: OutgoingMessage;
  /** More can be written to the question on its way: Lumen has it, and its answer has no words yet. */
  open?: boolean;
  /** Lumen writes other replies first. */
  waiting?: boolean;
  /** The stored reply. The outgoing message stays until the thread shows this very version. */
  reply?: Pick<ChatTurn, 'id' | 'createdAt'>;
  /** The reply that finished in this visit, or while nobody was looking. */
  freshTurnId?: string;
  /** How often a record was deleted for good meanwhile, for a page that holds words of its own. */
  erasures?: number;
}

/** What a model searched for is shown while it answers. A question that failed can stay for long. */
const withoutWords = (message: OutgoingMessage): OutgoingMessage => !message.steps ? message
  : { ...message, steps: message.steps.map((step) => step.lookup ? { ...step, lookup: { ...step.lookup, words: undefined } } : step) };

type Later = (run: () => void, ms: number) => unknown;
interface Io { stream: typeof apiStream; pause: (ms: number, signal: AbortSignal) => Promise<void> }

/** Words arrive far faster than they can be read. Longer replies cost more to lay out, so they wait a little longer. */
export const pace = (length: number) => Math.min(160, 48 + length / 100);

const io: Io = { stream: apiStream, pause: (ms, signal) => until(new Promise((resolve) => setTimeout(resolve, ms)), signal) };

/** Lumen has the message, so it counts as read after this long, or before that once anything of the reply arrives. */
export const READ_AFTER = 1_500;

/** A reply that was just stopped can hold Lumen's one place for a moment. */
const BUSY_TRIES = 5;

/** How often a reply is looked for again after the connection to Lumen was lost. */
const JOIN_TRIES = 8;
/** Every reply this window asked for or watched, so that it is not picked up a second time. */
const known = new Set<string>();
export const knowsRun = (run: string) => known.has(run);

const sessions = new Map<string, ChatSession>();
const onAnswering = new Set<() => void>();
const isLost = (error: unknown) => error instanceof ApiError && error.code === 'offline';
let unread: ReadonlySet<string> = new Set();
const onUnread = new Set<() => void>();
/** Chats with a new reply that nobody has read. */
function setUnread(id: string, news: boolean) {
  if (unread.has(id) === news) return;
  unread = new Set(news ? [...unread, id] : [...unread].filter((other) => other !== id));
  for (const listener of [...onUnread]) listener();
}
export const unreadNow = () => unread;
/** They were deleted, or read in another window. */
export function forgetUnread(chats: Iterable<string>) { for (const id of chats) setUnread(id, false); }
export const useUnread = () => useSyncExternalStore((listener) => { onUnread.add(listener); return () => { onUnread.delete(listener); }; }, unreadNow, unreadNow);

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
  /** The time that Lumen took the message and has not read it yet. A new one for each try, so an older one says nothing. */
  private taken?: object;
  /** The request that is out now. It ends when more is written to its question, which then goes again as a whole. */
  private request?: AbortController;
  /** What was written to the question on its way. */
  private more: string[] = [];
  private readonly stops: AnswerStops;
  /** A record was deleted for good while this reply was written. */
  private wiped = false;
  /** That record was the question itself, so nothing of it comes back. */
  private lost = false;
  /** Lumen's name for the reply being written. The page only watches it. */
  private run?: string;
  /** A reply ended and nobody has looked at it yet. */
  private news = false;
  /** Its window is closed, so nobody reads what is kept up to date in it. */
  private behind = false;
  private readonly viewers = new Set<() => void>();
  private readonly readers = new Set<() => void>();

  constructor(readonly id: string, words = '', private readonly later: Later = (run, ms) => setTimeout(run, ms), files: readonly ChatFile[] = []) {
    this.stops = new AnswerStops(id);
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
    this.look();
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

  /** Only this ends a reply. Leaving, reloading or closing the page does not. */
  stop() {
    if (!this.controller) return;
    this.controller.abort();
    if (this.run) this.stops.add(this.run);
    void this.stops.send();
  }

  setBehind(behind: boolean) {
    this.behind = behind;
    this.look();
  }

  /** Somebody looks at how it ended. */
  private look() {
    if (!(this.news || unread.has(this.id)) || !this.viewed || this.behind) return;
    this.news = false;
    setUnread(this.id, false);
    void api(`/api/chat/${this.id}/seen`, { method: 'POST', body: {}, keepalive: true }).catch(() => {});
  }

  /** Another window, or this page before it was loaded again, got a reply that nobody has read. */
  foundUnread() {
    this.news = true;
    setUnread(this.id, true);
    this.look();
  }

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

  /** Whether one of those questions was about something tagged, which its words do not say. */
  get tagged() {
    const { composer: { failures }, outgoing } = this.state;
    return [...failures, outgoing].some((item) => item?.tags?.length);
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
    this.compose(({ draft, aside, failures }) => ({ draft: own(draft), aside: aside && own(aside),
      failures: failures.filter((item) => item.clean && !(item.record && records.includes(item.record)))
        .map((item) => item.files ? { ...item, files: withoutRecords(item.files, records) } : item) }));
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
    this.more = [];
    const record = submission.record ?? (from.kind === 'failed' ? composer.failures.find((item) => item.id === from.id)?.record : undefined);
    const message: OutgoingMessage = { id: submission.id ?? crypto.randomUUID(), question, record, replace, provider, model, mode: submission.thinking, phase: 'sending', text: '', ...(submission.files?.length ? { files: submission.files } : {}), ...(submission.tags?.length ? { tags: submission.tags } : {}), ...(submission.untagged ? { untagged: true } : {}) };
    this.live = this.shown = message;
    keepChat(this.id, this.draft);
    this.update({
      outgoing: message, reply: undefined, freshTurnId: undefined, waiting: false,
      composer: from.kind === 'draft' ? emptyDraft(composer)
        : from.kind === 'failed' ? { ...composer, failures: composer.failures.filter((item) => item.id !== from.id) } : composer,
    });
    announceAnswering();
    return this.carry(client, controller, { from, before: composer.draft, kept: Boolean(submission.id), question, latest: observed.latest }, async () => {
      if (submission.files?.length) {
        // Nothing is saved for a question whose model is gone already.
        await submission.check?.();
        await until(saveFiles(client, submission.files, submission.locale, signal), signal);
      }
      return this.receive({ ...submission, page: filesPage(submission.files ?? []) ?? tagsPage(submission.tags ?? []) ?? submission.page,
        pictures: toldRecords(submission.pictures, submission.files) }, signal, stream, pause);
    });
  }

  /** Watches a reply that Lumen is writing already, or that failed while nobody looked. Nothing is asked again. */
  async join(client: QueryClient, held: RunningAnswer, { stream, pause }: Io = io): Promise<Outcome | undefined> {
    if (this.controller || known.has(held.run)) return undefined;
    const controller = this.controller = new AbortController();
    const { run, question, provider, model, mode, replace, latest, record, untagged } = held;
    this.draft = held.draft;
    this.began = 0;
    this.wiped = this.lost = false;
    this.more = [];
    this.live = this.shown = { id: run, question, record, replace, untagged, provider, model, mode, phase: 'sent', text: '', progress: this.seen({}) };
    keepChat(this.id, this.draft);
    this.update({ outgoing: this.live, reply: undefined, freshTurnId: undefined, waiting: held.state === 'waiting' });
    announceAnswering();
    this.name(run);
    return this.carry(client, controller, { from: { kind: 'failed', id: run }, question, latest, watched: true }, () => this.again(controller.signal, stream, pause));
  }

  private name(run: string) {
    this.run = run;
    known.add(run);
  }

  /** From a question on its way to its stored reply, or to a message that says why there is none. */
  private async carry(client: QueryClient, controller: AbortController, asked: { from: Submission['from']; before?: Draft; /** The small window keeps the whole question in sight by itself. */ kept?: boolean; question: string; latest: ChatObservation['latest']; /** Another window asked it. */ watched?: boolean }, reply: () => Promise<ChatDetail>): Promise<Outcome> {
    const { signal } = controller;
    const { from, question } = asked;
    const message = this.live!;
    const { queryKey } = chatQuery(this.id);
    try {
      const detail = await reply();
      // A refetch that began before the reply was stored would put the old thread back.
      await client.cancelQueries({ queryKey });
      client.setQueryData<ChatDetail>(queryKey, (cached) => cached ? detail : undefined);
      this.finish(detail);
      for (const key of [['chats'], ['usage'], setupQuery.queryKey]) void client.invalidateQueries({ queryKey: key });
      return { state: 'done' };
    } catch (caught) {
      // Another window stopped it, or asks it again with more words. That one has the question, so it is not offered here as well.
      if (asked.watched && !signal.aborted && caught instanceof ApiError && caught.code === 'cancelled') {
        this.settle();
        for (const key of [['chats'], queryKey]) void client.invalidateQueries({ queryKey: key });
        return { state: 'stale' };
      }
      // Nothing can be added to it any more.
      this.closeQuestion();
      const error = this.more.length ? afterAdding(caught) : caught;
      const stale = error instanceof ApiError && ['chat_stale', 'chat_studio_stale'].includes(error.code);
      const more = asked.kept ? [] : [...this.more];
      const left = stale && more.length ? await unanswered(client, this.id, asked, more) : undefined;
      const { wiped, lost } = this;
      const whole = this.live?.question ?? question;
      const erased = error instanceof ApiError && error.code === 'answer_erased';
      const words = splitQuestion(whole).text;
      // Lumen was answering already: the chat says why that ended, and the question can be asked again.
      const gone = wiped && !lost && this.live !== undefined && this.live.phase !== 'sending';
      // Lumen ended it before this window heard why. What came so far may repeat the record, and so may a quote.
      const failed: FailedMessage = erased && !wiped ? { ...message, question: words, phase: this.live?.phase ?? 'sent', text: '', clean: true, error }
        : wiped ? { ...message, question: words, files: message.files?.filter(({ record }) => !record), phase: this.live?.phase ?? 'sending', ...(gone && { text: '', clean: true, error: new ApiError('answer_erased') }) }
        : { ...withoutWords(this.live ?? message), ...(this.live?.progress && { progress: { ...this.live.progress, ended: performance.now() } }), error: signal.aborted ? undefined : error };
      // Words are only added to a question that Lumen had already, so it is never called "not sent" after that.
      if (this.more.length && failed.phase === 'sending') failed.phase = 'sent';
      const { composer: now } = this.state;
      this.live = this.shown = undefined;
      // A question asked again still stands in the chat, so only what was added to it goes back into the box.
      const rest = left ?? (from.kind === 'turn' ? more : undefined);
      const back = rest ? rest.length ? { text: rest.join('\n\n') } : undefined : from.kind !== 'draft' ? undefined
        : wiped ? { text: words, files: failed.files } : { ...asked.before, text: [asked.before?.text, ...more].join('\n\n') };
      this.update({
        outgoing: undefined, waiting: undefined, open: undefined,
        composer: !stale && (!wiped || gone) ? { ...now, failures: [...now.failures, failed] }
          : (rest && !back) || lost ? now : recoverStaleSend(now, back, left && back ? { ...failed, question: back.text } : failed),
      });
      // Ask was changed elsewhere, so this page shows the old model until it reads the settings again.
      if (caught instanceof ApiError && ['suggest_no_model', 'suggest_model_changed', 'answer_turned_off', 'reply_stopped'].includes(caught.code)) void client.invalidateQueries({ queryKey: settingsQuery.queryKey });
      if (stale) for (const key of [['studio', 'chat', this.id], ['chats'], queryKey, ['usage']]) void client.invalidateQueries({ queryKey: key });
      this.release(controller);
      // The person who stopped it has seen how it ended.
      this.news = !signal.aborted;
      this.look();
      if (!stale && failed.phase !== 'sending' && await this.stored(client, { question: whole, latest: asked.latest }, failed)) return { state: 'done' };
      return { state: stale ? 'stale' : 'failed', error: failed.error, ...(this.more.length && { question: whole }) };
    } finally {
      this.release(controller);
    }
  }

  private release(controller: AbortController) {
    if (this.controller !== controller) return;
    this.controller = this.run = undefined;
    if (this.viewed) releaseChat(this.id);
    announceAnswering();
  }

  private finish(detail: ChatDetail) {
    const turn = detail.turns.at(-1);
    this.request = undefined;
    this.draft = false;
    if (this.busy) keepChat(this.id, false);
    this.flush();
    this.update({ reply: turn && { id: turn.id, createdAt: turn.createdAt }, freshTurnId: turn?.id });
    this.news = true;
    setUnread(this.id, !this.viewed || this.behind);
    this.look();
    if (!this.viewed) this.settle();
  }

  /** Whether `words` can still be written to the question on its way. */
  takes(words: string) {
    const { live, request, state: { open } } = this;
    return Boolean(open && live && request && words.trim() && !live.text.trim() && `${live.question}\n\n${words.trim()}`.length <= QUESTION_LIMIT);
  }

  /** Writes them to it. False when it is too late, and then nothing changed. */
  add(words: string) {
    const more = words.trim();
    const { live, request } = this;
    if (!live || !request || !this.takes(words)) return false;
    const { id, question, record, replace, untagged, provider, model, mode, files, tags } = live;
    this.more.push(more);
    this.live = { id, question: `${question}\n\n${more}`, record, replace, untagged, provider, model, mode, files, tags, phase: 'sending', text: '' };
    this.flush();
    this.update({ outgoing: this.live, open: undefined, waiting: false });
    request.abort();
    return true;
  }

  /** From here on the answer stands, and what is written next is a question of its own. */
  private closeQuestion() {
    if (this.state.open) this.update({ open: undefined });
  }

  private async receive(submission: Submission, signal: AbortSignal, stream: Io['stream'], pause: Io['pause']) {
    const { replace, provider, model, thinking, locale, observed, page, tags, untagged, pictures, check } = submission;
    for (let tries = 1; ; tries++) {
      const ended = this.stops.send();
      if (ended) await until(ended, signal);
      const question = this.live?.question ?? submission.question;
      const request = this.request = new AbortController();
      const both = AbortSignal.any([signal, request.signal]);
      const chosen = check ? await until(check(), signal) : submission.chosen;
      const run = crypto.randomUUID();
      const heard = this.hear(both);
      let taken = false;
      this.name(run);
      try {
        await stream<ChatStreamEvent>(`/api/chat/${this.id}/send`, {
          body: { question, thinking, provider, model, chosen, locale, replace, observed, page, tagged: tags?.length ? true : untagged ? false : undefined, pictures, typed: [splitQuestion(submission.question).text, ...this.more].every(wasTyped), opening: true, run, record: this.live?.record }, signal: both,
          // The server answers the request before the model replies, which is what makes it sent.
          fetch: (async (...input: Parameters<typeof fetch>) => {
            const response = await fetch(...input);
            if (response.ok && !both.aborted) { taken = true; this.sent(); }
            return response;
          }) as typeof fetch,
          onEvent: heard.event,
        });
        if (!heard.detail()) throw new ApiError('offline');
        return heard.detail()!;
      } catch (error) {
        // The reply is stored once it is announced, even if the connection drops right after.
        const detail = heard.detail();
        if (detail) return detail;
        if (taken && !both.aborted && isLost(error)) {
          try { return await this.again(both, stream, pause, error); } catch (ended) { if (!request.signal.aborted) throw ended; }
        }
        // Turned away for now, so nobody reads it until it is taken again.
        this.taken = undefined;
        if (request.signal.aborted && !signal.aborted) {
          // Leaving does not end it. It must not be stored, and only one answer of a chat is written at a time.
          this.stops.add(run);
          tries = 0;
          continue;
        }
        if (!(error instanceof ApiError && error.code === 'generation_busy') || signal.aborted || tries >= BUSY_TRIES) throw error;
        await pause(tries * 300, signal);
      }
    }
  }

  /** The connection ended and not the reply, so it is watched again. The question never goes out a second time. */
  private async again(signal: AbortSignal, stream: Io['stream'], pause: Io['pause'], lost?: unknown): Promise<ChatDetail> {
    for (let tries = 1; ; tries++) {
      if (lost) await pause(Math.min(tries * 300, 2_000), signal);
      const heard = this.hear(signal);
      try {
        await stream<ChatStreamEvent>(`/api/chat/${this.id}/answer?run=${this.run}`, { signal, onEvent: heard.event });
        if (!heard.detail()) throw new ApiError('offline');
        return heard.detail()!;
      } catch (error) {
        const detail = heard.detail();
        if (detail) return detail;
        // Lumen was started again since, or the reply ended and was seen elsewhere. Its chat says whether it was stored.
        if (error instanceof ApiError && error.code === 'not_found') throw lost ?? new ApiError('offline');
        if (signal.aborted || !isLost(error) || tries >= JOIN_TRIES) throw error;
        lost = error;
      }
    }
  }

  /** Puts what Lumen says about the reply into the message on its way. */
  private hear(signal: AbortSignal) {
    let detail: ChatDetail | undefined;
    let steps: ActivityStep[] = [];
    let at: number[] = [];
    const event = (event: ChatStreamEvent) => {
      if (detail || signal.aborted) return;
      if (event.type === 'done') { detail = event.detail; this.closeQuestion(); return; }
      if (['read', 'opening', 'delta', 'thinking'].includes(event.type)) this.seenRead();
      if (event.type === 'step') this.grow({ steps: steps = [...steps, event.step], progress: this.seen({ at: at = [...at, performance.now()], ...(event.step.lookup && { read: undefined }) }) });
      // Words before a lookup are not the answer, and the model goes on thinking after it.
      else if (event.type === 'again') this.grow({ text: '', progress: this.seen({ word: undefined }), thinking: this.live?.thinking && { ...this.live.thinking, until: undefined } });
      else if (event.type === 'now') this.grow({ progress: this.seen({ ...(event.now && { now: event.now }), ...(event.places && { places: event.places }), ...(event.looking && { looking: { list: event.looking, after: steps.filter(({ lookup }) => lookup).length, since: performance.now() } }) }) });
      else if (event.type === 'read') this.grow({ progress: this.seen({ read: this.live?.progress?.read ?? performance.now() }) });
      else if (event.type === 'opening') this.grow({ opening: event.text });
      else if (event.type === 'waiting') {
        // Nobody reads it before it is its turn.
        this.taken = undefined;
        this.update({ waiting: event.waiting });
        // Its first step begins now, not when it was asked.
        if (!event.waiting) { this.grow({ progress: { began: performance.now(), at: [] } }); this.sent(); }
      } else if (event.type === 'joined') {
        const { far } = event;
        const begin = performance.now() - far.age;
        const when = (ms: number | undefined) => ms === undefined ? undefined : begin + ms;
        steps = far.steps;
        at = far.at.map((ms) => begin + ms);
        this.began = when(far.word) ?? 0;
        const files = event.files && filesOf({ page: event.files });
        if (far.text.trim()) this.closeQuestion();
        this.grow({ text: far.text, opening: far.opening, steps, ...(files?.length ? { files } : {}), ...(event.tags?.length ? { tags: event.tags } : {}),
          phase: event.waiting ? 'sent' : 'read', thinking: far.thinking && { ...far.thinking, since: begin + far.thinking.since, until: when(far.thinking.until) },
          progress: { began: begin, at, now: far.now, places: far.places, looking: far.looking && { ...far.looking, since: begin + far.looking.since }, read: when(far.read), word: when(far.word) } });
        this.flush();
        this.update({ waiting: event.waiting, outgoing: this.live });
      } else if (event.type === 'delta') {
        this.began ||= performance.now();
        if (event.text.trim()) this.closeQuestion();
        const thinking = this.live?.thinking;
        const word = this.live?.progress?.word ?? (event.text.trim() ? performance.now() : undefined);
        this.grow({ text: (this.live?.text ?? '') + event.text, progress: this.seen({ word }),
          ...(thinking && !thinking.until && event.text.trim() ? { thinking: { ...thinking, until: performance.now() } } : {}) });
      } else if (event.type === 'thinking') {
        const { text = '', since = performance.now(), until } = this.live?.thinking ?? {};
        this.grow({ thinking: { text: text + event.text, kind: event.kind, since, until }, progress: this.seen({ read: this.live?.progress?.read ?? performance.now() }) });
      }
    };
    return { event, detail: () => detail };
  }

  /** What the page has seen of the reply so far, with `change`. */
  private seen(change: Partial<Progress>): Progress {
    return { ...(this.live?.progress ?? { began: performance.now(), at: [] }), ...change };
  }

  private sent() {
    if (!this.live || this.live.phase === 'read') return;
    if (this.live.phase === 'sending') {
      this.live = { ...this.live, phase: 'sent', progress: this.seen({}) };
      this.flush();
      this.update({ outgoing: this.live, open: true });
    }
    const { controller } = this;
    const taken = this.taken = {};
    this.later(() => {
      if (this.taken !== taken || this.controller !== controller || controller?.signal.aborted) return;
      this.seenRead();
      this.flush();
    }, READ_AFTER);
  }

  /** Whoever answers has seen the message. Drawn with what comes next. */
  private seenRead() {
    this.taken = undefined;
    if (this.live?.phase === 'sent') this.live = { ...this.live, phase: 'read' };
  }

  /** Stopping or losing the connection at the last moment can leave the whole reply stored. Then it is shown, not offered again. */
  private async stored(client: QueryClient, { question, latest }: Pick<RunningAnswer, 'question' | 'latest'>, failed: FailedMessage) {
    const last = await lastTurn(client, this.id);
    if (!last || last.createdAt === latest?.createdAt || last.question !== question) return false;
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
/** They were about something tagged, which stays behind. The next box says so. */
let alone = false;
export const keepUnsent = (words: string, files: ChatFile[] = [], tagged = false) => { if (words || files.length) [unsent, unsentWith, alone] = [words, files, tagged]; };
/** Files that join what waits there already. */
export const keepUnsentFiles = (files: readonly ChatFile[]) => { unsentWith = [...unsentWith, ...files]; };
export const unsentWords = () => unsent;
export const unsentFiles = () => unsentWith;
export const unsentAlone = () => alone;
export const clearUnsent = () => { [unsent, unsentWith, alone] = ['', [], false]; };
/** Puts them in the box of a new chat, beside files that are there. A box with other words is left alone, and these wait on. True when they were about something tagged. */
export function takeUnsent(session: ChatSession) {
  const { text, files = [] } = session.read().composer.draft;
  if (unsent && text.trim() && text !== unsent) return false;
  const tagged = alone;
  const [words, more] = [unsent || text, unsentWith.filter((file) => !files.includes(file))];
  clearUnsent();
  if (words !== text || more.length) session.compose((state) => ({ ...state, draft: { ...state.draft, text: words, files: [...files, ...more] } }));
  return tagged;
}

/** Forgets what the chats of this window hold about a record that was deleted for good, and the chats deleted with it. */
export function forgetErasedWords(chats: readonly string[], records: readonly string[] = []) {
  forgetUnread(chats);
  for (const session of [...sessions.values()]) session.forgetErased(chats.includes(session.id), records);
  // Quotes above the words of a new chat.
  unsent = unsent.replace(/^> [^\n]+\n\n/gm, '');
  unsentWith = withoutRecords(unsentWith, records) ?? [];
}
