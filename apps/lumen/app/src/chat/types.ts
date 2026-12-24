import type { AskCard, AskPick } from '../chat-asks/types';
import type { PageNote, PageUsed } from '../chat-page/types';
import type { SentTag, TagNote, TagUsed } from '../chat-tags/sent';
import type { LinkedRecord } from '../db/links';
import type { AskSource } from '../generate/ask-context';
import type { LookupKind } from '../lookups/types';
import type { ReadShare } from '../mind/read-share';
import type { QuestionSearch } from '../embeddings/types';
import type { UsageCharge, UsageGroup } from '../usage/types';
import type { WebUsed } from '../web/types';
import type { CopiedFrom } from './copy';
import type { Given, Recalled } from './given';

export type ChatScope =
  | { kind: 'all' }
  | { kind: 'collections'; ids: string[] }
  | { kind: 'records'; ids: string[] };

export interface ChatThread {
  id: string;
  title: string;
  pinned: boolean;
  /** Put out of the list. Nothing of it is deleted, and writing in it brings it back. */
  archived?: boolean;
  scope: ChatScope;
  /** Only when it is limited to datasets: whether records these link to in other ones go along. */
  linked?: boolean;
  provider: string | null;
  model: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ChatTurn {
  id: string;
  question: string;
  answer: string;
  activity?: ChatActivity;
  /** What somebody opened or closed in this answer: a map, a table or a file. */
  shown?: Record<string, boolean>;
  /** Where a message of a chat that was started from another one stood first. */
  copied?: CopiedFrom;
  /** On the last of those: the chat they came from, or null once it was deleted. */
  origin?: { chat: { id: string; title: string } | null };
  /** IDs of replaced messages retained solely as undo targets. */
  priorReceipts?: { id: string; createdAt: number }[];
  /** Whether the server allows a fresh local scan of this message. */
  learnOnSend?: boolean;
  hasLearningReceipt?: boolean;
  sources: AskSource[];
  /** What `activity.leftOut` names, as far as it still exists. */
  leftOut?: ChatLeftOut;
  /** The older chats that `activity.recalled` names, as far as they still exist. */
  olderChats?: { id: string; title: string }[];
  /** What `activity.page` names, as far as it still exists. */
  page?: PageUsed;
  /** What was tagged for the question, with the names of what still exists. */
  tags?: TagUsed[];
  /** Sources that hold only the beginning of their file, as they are now. */
  cut?: (LinkedRecord & { share: ReadShare })[];
  provider: string;
  model: string;
  usage?: UsageCharge;
  createdAt: number;
}

export interface ChatObservation {
  scope: ChatScope;
  /** What the page says about linked records. The server goes by its own choice, and refuses when that would send more than this. */
  linked?: boolean;
  studio: { id: string; updatedAt: number }[];
  latest: Pick<ChatTurn, 'id' | 'createdAt'> | null;
}

export interface ChatDetail {
  studio: ChatObservation['studio'];
  thread: ChatThread;
  turns: ChatTurn[];
  usage: UsageGroup;
  /** Only for a chat without a message, which Lumen does not store: the start of Lumen it lives in. */
  run?: string;
}

export function observedChat({ thread, studio, turns }: ChatDetail): ChatObservation {
  const last = turns.at(-1);
  return { scope: thread.scope, ...(thread.linked === undefined ? {} : { linked: thread.linked }), studio, latest: last ? { id: last.id, createdAt: last.createdAt } : null };
}

export type ChatStreamEvent =
  | { type: 'step'; step: ActivityStep }
  /** The words so far were not the answer: the model looks something up first. */
  | { type: 'again' }
  /** What happens within a step. Only for the page that waits, and never kept. */
  | ({ type: 'now' } & ActivityNow)
  /** The model has the question: the first of its reply arrived, shown or not. */
  | { type: 'read' }
  /** A short first message, before anything was read. At most one, and never after the first `delta`. */
  | { type: 'opening'; text: string }
  | { type: 'delta'; text: string }
  /** The next piece of the model's thinking, before or between the words of its answer. */
  | { type: 'thinking'; text: string; kind: ThinkingKind }
  /** Other answers go first. */
  | { type: 'waiting'; waiting: boolean }
  /** For a page that came later: all of it so far. */
  | { type: 'joined'; waiting: boolean; far: AnswerSoFar } & SentAlong
  | { type: 'done'; detail: ChatDetail };

/** An answer that Lumen is writing, or that ended and was not seen yet. */
export interface RunningAnswer {
  chat: string;
  run: string;
  state: 'waiting' | 'writing' | 'failed' | 'done';
  question: string;
  provider: string;
  model: string;
  mode: ThinkingMode;
  replace?: string;
  latest: ChatObservation['latest'];
  draft: boolean;
  /** The record the question was saved as before it was asked. It goes with that record. */
  record?: string;
  /** It is asked without what was tagged for it before, also when it is asked again. */
  untagged?: boolean;
  /** What was chosen on the card it answers. Without it, the words of that card would count as the person's when it is asked again. */
  answers?: AskPick[];
}

/** The files or tagged records of a question, for a page that did not send it. */
export interface SentAlong { files?: PageUsed; tags?: SentTag[] }

/** All times are milliseconds since the question came. */
export interface AnswerSoFar {
  age: number;
  text: string;
  steps: ActivityStep[];
  at: number[];
  now?: ActivityNow['now'];
  places?: PlaceCount[];
  /** What is being looked up, and how many lookups were over before it. */
  looking?: { list: NonNullable<ActivityNow['looking']>; after: number; since: number };
  read?: number;
  word?: number;
  thinking?: Pick<ChatThinking, 'text' | 'kind'> & { since: number; until?: number };
  /** The first message, once it was shown. */
  opening?: string;
}

export type ThinkingMode = 'standard' | 'summary' | 'research';

/** All of what the model wrote while thinking, or a summary its provider made of it. */
export type ThinkingKind = 'full' | 'summary';

/** Only what the model or its provider returned. Absent when reasoning is off or nothing came back. */
export interface ChatThinking {
  text: string;
  kind: ThinkingKind;
  /** From the first piece of thinking to the first visible word. */
  ms: number;
}

/** One of several searches that the model asked for at once. */
export interface SearchPart {
  /** As in `LookupStep`: only for the page that waits, and never kept. */
  words?: string;
  way?: 'words' | 'meaning' | 'both';
}

/** One thing the model looked up before it answered. */
export interface LookupStep {
  kind: LookupKind;
  /** What it searched for. Only shown while the answer is made, and never kept. */
  words?: string;
  failed?: true;
  /** Each search by itself, when there were several. A record can be found by more than one, so together they can be more than the step's `count`. */
  searches?: (SearchPart & { count: number })[];
  /** It asked for a search by meaning while that was not ready, so only words were searched for. */
  noMeaning?: true;
  /** It went to the web: `search` there, or `open` for one of its pages, with the site as `words`. These words are kept. */
  web?: true;
  /** Words of a web search that came from a record. They are shown while it runs and not kept. */
  once?: true;
  /** A web search that was not sent, as its words stand only in records. */
  held?: true;
}

/** How many records of one collection. */
export interface PlaceCount { id: string; count: number }

export interface ActivityNow {
  /** Its meaning is worked out, or records are searched. */
  now?: 'question' | 'search';
  /** Where the records that were found are, most first. */
  places?: PlaceCount[];
  /** What the model asked for in one go and is being looked up now. The finished steps follow in the same order. */
  looking?: { kind: LookupKind; words?: string; searches?: SearchPart[] }[];
}

export interface ActivityStep {
  /** On a `search` that the model asked for. An earlier Lumen knows no other kind of step and shows it as a search. */
  lookup?: LookupStep;
  kind: 'history' | 'shortened' | 'search' | 'words' | 'context' | 'links' | 'left' | 'belongs' | 'facts' | 'outline' | 'recall' | 'profile' | 'memories' | 'chats' | 'answer' | 'citations' | 'complete';
  elapsedMs: number;
  count?: number;
  /** What `count` was chosen from: on `context`, the records that were searched. */
  of?: number;
}

/** Measured around the model call that wrote the answer, not the search before it. */
export interface AnswerSpeed {
  /** Until the model produced anything, thinking included. Absent when the reply came in one piece. */
  startMs?: number;
  /** Until the first visible word. */
  wordMs?: number;
  totalMs: number;
  inputTokens?: number;
  /** The parts of `inputTokens` that a provider read from what it kept, and that it kept for the next question. */
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  /** What the model can hold, when its server says. */
  contextTokens?: number;
}

/** Records of other organizations that the question kept out of the request: whose they were, and those closest to the question. */
export interface LeftOutIds { organizations: string[]; records: string[] }
export interface ChatLeftOut { organizations: LinkedRecord[]; records: LinkedRecord[] }

export interface ChatActivity {
  mode: ThinkingMode;
  steps: ActivityStep[];
  /** The first message the person saw above the answer. It was written from the question alone, and no model gets it again. */
  opening?: string;
  outline?: string;
  summary?: string;
  thinking?: ChatThinking;
  reasoningTokens?: number;
  speed?: AnswerSpeed;
  /** How the records for the question were found. Absent when a person chose them. */
  search?: QuestionSearch;
  /** Set by Lumen, and never shown to the model. */
  leftOut?: LeftOutIds;
  /** For a chat that is limited to datasets: how many records of which other datasets are linked to those of the answer. They were not sent, and neither is this. */
  elsewhere?: Record<string, number>;
  /** In such a chat: the answer before this one stayed out, as it was written with more than those datasets in front of the model. */
  apart?: true;
  recalled?: Recalled;
  /** What was sent with the question, by id. It stays on this computer's server and never reaches the page. */
  given?: Given;
  /**
   * A record this answer was written with was deleted for good, so no model gets the question and the answer any more.
   * Only the answer stays out when it gives a fact that a person removed.
   */
  unread?: boolean | 'answer';
  /** The question is only held back, as it may or may not repeat a removed fact: which facts, and whether the answer stays out also when they are back. */
  held?: { facts: string[]; answer: boolean };
  /** The page the question was asked on. */
  page?: PageNote;
  /** The person typed every word of the question. */
  typed?: true;
  /** What it searched for and read on the web. Not records, and never counted as such. */
  web?: WebUsed;
  /** What a person tagged for the question. */
  tags?: TagNote[];
  /** On the last message: the chat was limited after it, and something that was tagged before is outside now. */
  tagsEnded?: true;
  /** Shown in several bubbles. Absent on answers from before, which keep their look. */
  bubbles?: true;
  /** It ended because it needs the web, which was off. The card for that is shown under it. */
  webOffer?: true;
  /** Questions for the person that end this answer. */
  ask?: AskCard;
  /** What the person chose on the card of the message before, one for each of its questions. */
  answers?: AskPick[];
}
