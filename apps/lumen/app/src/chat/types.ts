import type { PageNote, PageUsed } from '../chat-page/types';
import type { LinkedRecord } from '../db/links';
import type { AskSource } from '../generate/ask-context';
import type { ReadShare } from '../mind/read-share';
import type { QuestionSearch } from '../embeddings/types';
import type { UsageCharge, UsageGroup } from '../usage/types';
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
  scope: ChatScope;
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
  /** Sources that hold only the beginning of their file, as they are now. */
  cut?: (LinkedRecord & { share: ReadShare })[];
  provider: string;
  model: string;
  usage?: UsageCharge;
  createdAt: number;
}

export interface ChatObservation {
  scope: ChatScope;
  studio: { id: string; updatedAt: number }[];
  latest: Pick<ChatTurn, 'id' | 'createdAt'> | null;
}

export interface ChatDetail {
  studio: ChatObservation['studio'];
  thread: ChatThread;
  turns: ChatTurn[];
  usage: UsageGroup;
}

export function observedChat({ thread, studio, turns }: ChatDetail): ChatObservation {
  const last = turns.at(-1);
  return { scope: thread.scope, studio, latest: last ? { id: last.id, createdAt: last.createdAt } : null };
}

export type ChatStreamEvent =
  | { type: 'step'; step: ActivityStep }
  /** What happens within a step. Only for the page that waits, and never kept. */
  | ({ type: 'now' } & ActivityNow)
  /** The model has the question: the first of its reply arrived, shown or not. */
  | { type: 'read' }
  | { type: 'delta'; text: string }
  /** The next piece of the model's thinking, before or between the words of its answer. */
  | { type: 'thinking'; text: string; kind: ThinkingKind }
  | { type: 'done'; detail: ChatDetail };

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

/** How many records of one collection. */
export interface PlaceCount { id: string; count: number }

export interface ActivityNow {
  /** Its meaning is worked out, or records are searched. */
  now?: 'question' | 'search';
  /** Where the records that were found are, most first. */
  places?: PlaceCount[];
}

export interface ActivityStep {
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
  outline?: string;
  summary?: string;
  thinking?: ChatThinking;
  reasoningTokens?: number;
  speed?: AnswerSpeed;
  /** How the records for the question were found. Absent when a person chose them. */
  search?: QuestionSearch;
  /** Set by Lumen, and never shown to the model. */
  leftOut?: LeftOutIds;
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
}
