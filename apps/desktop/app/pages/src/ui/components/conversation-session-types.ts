import type { ChatObservation, ChatTurn, ThinkingMode } from '../../chat/types';
import type { AskPick } from '../../chat-asks/types';
import type { PageRef } from '../../chat-page/types';
import type { AskChoice } from '../../generate/chosen-model';
import type { PicturesTold } from '../../chat-files/types';
import type { ChatFile } from '../chat-files';
import type { ComposerState } from '../chat-api';
import type { BoxTag } from '../lib/box-tags';
import type { OutgoingMessage } from './conversation-pending';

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
  /** What was chosen on the card of the message before. The question says the same in words. */
  answers?: AskPick[];
  /** Who gets the pictures among them, as the person read it above Send. */
  pictures?: PicturesTold;
  /** What the person chose for it. Left out when a stored question is asked again, which keeps its own. */
  tags?: readonly BoxTag[];
  /** Throws when this must not go to its model any more. Asked right before every try, so also after waiting for another chat. */
  check?: () => Promise<AskChoice | void>;
  from: { kind: 'draft' } | { kind: 'turn' } | { kind: 'failed'; id: string };
}

export type Outcome = { state: 'done' } | { state: 'stale' | 'failed'; error?: unknown; /** With everything that was written to it on its way. Absent when nothing was. */ question?: string; tags?: readonly BoxTag[] };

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
