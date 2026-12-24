import type { trackActivity } from '../chat/activity';
import type { LinkedYes } from '../chat/linked-choice';
import type { ChatObservation } from '../chat/types';
import type { PageRef } from '../chat-page/types';
import type { SentTag } from '../chat-tags/sent';
import type { Had, Prepared } from '../lookups/types';
import type { AskChoice } from './chosen-model';
import type { EarlierTurn } from './conversation';
import type { ModelPicture } from './types';

/** A question about records, as `GenerationService.ask` takes it. */
export interface AskRequest {
  /** Also sends records the answer's records link to. Chosen records stay the only ones, unless this says otherwise. */
  expandLinks?: boolean;
  trace?: ReturnType<typeof trackActivity>;
  collectionId?: string;
  collectionIds?: string[];
  /** The turns before this question, oldest first, with what each of them was sent. */
  turns?: readonly EarlierTurn[];
  threadId?: string;
  observed?: ChatObservation;
  /** The yes to linked records the question was sent with. Without it, the one the chat has now. */
  linked?: LinkedYes;
  onDelta?: (text: string) => void;
  /** Asks the model for a short first message too. It comes before the first `onDelta`, or not at all. */
  onOpening?: (text: string) => void;
  /** What was written so far was not the answer: the model looks something up first. */
  onAgain?: () => void;
  /** The model has the question and began. Not called when its reply comes in one piece. */
  onStart?: () => void;
  provider: string;
  model?: string;
  /** What Ask was set to when the person sent the question. Without it, what it is set to now. */
  chosen?: AskChoice;
  question: string;
  /** Whether the person typed every word of it. */
  typed?: boolean;
  /** The person's own part of it, when it quotes something. Only that names an organization. */
  names?: string;
  /** Only what the person wrote, when the question is an answer to a card. What was chosen there are the words of a model. */
  written?: string;
  /** What the person had in front of them, checked by its schema. It adds to what the question finds. */
  page?: PageRef;
  /** The page is what the person opened this chat about, which is not sent without it. */
  tagged?: boolean;
  /** What the person tagged for this question, checked by its schema. */
  tags?: SentTag[];
  /** The pictures among its files, by record. Only when the person read above Send that this model gets them. */
  pictures?: (asked: { provider: string; model: string }, signal: AbortSignal) => Promise<Map<string, ModelPicture>>;
  /** The starting records, or automatic selection from the collection. */
  recordIds?: unknown;
  locale?: string;
  /** Set by a lookup, whose own generator sends nothing. */
  lookup?: Had & { heard: string; found: (prepared: Prepared) => void };
}
