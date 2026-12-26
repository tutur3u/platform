import { Check, CheckCheck, CircleAlert, Clock, Pencil, RotateCcw, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { heldBack } from '../../generate/chosen-model';
import { ApiError } from '../api';
import type { AskPick } from '../../chat-asks/types';
import type { ChatFile } from '../chat-files';
import { useI18n } from '../i18n';
import { useCanRead } from '../read-aloud-api';
import type { ActivityStep, ChatThinking, ThinkingMode } from '../../chat/types';
import type { Progress } from '../lib/step-rows';
import { AnswerBubbles } from './answer-bubbles';
import { LiveStats } from './answer-stats';
import { ArtifactContext } from './artifact-frame';
import { ChatIdentity } from './chat-identity';
import { useArrival, useGrowing } from './chat-motion';
import { LiveOpening } from './chat-opening';
import { LongMessage } from './conversation-long-message';
import { isRuntime, LoadAnyway } from './load-anyway';
import { MessageQuote } from './conversation-quote';
import { splitQuestion } from './conversation-text';
import type { BoxTag } from '../lib/box-tags';
import { QuestionText, SentTags, useOutgoingTags } from './sent-tags';
import { Markdown } from './markdown';
import { SendFilesAgain, SentFiles } from './files/chat-file';
import { EndedSteps, LiveSteps, SpokenStep } from './reply-progress';

/** A question on its way. `sent` means Lumen accepted it, `read` that the model has it and began its reply. */
export interface OutgoingMessage {
  id: string;
  question: string;
  /** The record its words were saved as, before they were asked instead. */
  record?: string;
  /** The turn this question rewrites; that turn and later ones are stored until the new reply is. */
  replace?: string;
  files?: ChatFile[];
  /** What was tagged for it. */
  tags?: readonly BoxTag[];
  /** What was chosen on a card, to send it once more after a failure. */
  answers?: AskPick[];
  provider: string;
  model: string;
  mode?: ThinkingMode;
  steps?: ActivityStep[];
  /** When the page saw what of it. */
  progress?: Progress;
  /** What the model returned of its thinking so far; `until` is when the first word of the answer came. */
  thinking?: Pick<ChatThinking, 'text' | 'kind'> & { since: number; until?: number };
  phase: 'sending' | 'sent' | 'read';
  /** The first message of the reply, above its answer. */
  opening?: string;
  text: string;
  /** The stored turn that takes this message's place once the thread shows it. */
  replyId?: string;
}

export interface FailedMessage extends OutgoingMessage {
  /** Absent when the reader stopped the reply. */
  error?: unknown;
  /** Holds only the person's own words, so it may stay when a record is deleted for good. */
  clean?: boolean;
}

/** Lumen accepted the question and then held it back: its key or its model could not be used any more. A research plan may have gone out before. */
const wasHeldBack = ({ error, steps }: FailedMessage) => error instanceof ApiError && !steps?.some(({ kind }) => kind === 'outline') && heldBack(error.code);

/** Numbers in an unfinished reply have no stored sources to lead to yet. */
const noCitation = () => undefined;
/** What it shows has its frame already, so nothing changes its place when the answer is there. */
const WRITING = { live: true };
/** No answer was stored, so nothing can be remembered with it. */
const UNSTORED = {};

export function TypingDots() {
  return <span className="chat-typing" aria-hidden="true"><span /><span /><span /></span>;
}

const DELIVERY = {
  sending: [Clock, 'conversation.sending'], sent: [Check, 'conversation.sent'], read: [CheckCheck, 'conversation.read'],
} as const;

/** One check once Lumen has the question, two once the model has it. The word beside them says the same. */
export function DeliveryStatus({ phase }: { phase: OutgoingMessage['phase'] }) {
  const { t } = useI18n();
  const [Icon, word] = DELIVERY[phase];
  return <p key={phase} className="chat-status" data-phase={phase}><Icon aria-hidden="true" />{t(word)}</p>;
}

export function QuestionBubble({ question, files = [], tags, foldAt, onJump }: { question: string; files?: readonly ChatFile[]; tags?: readonly BoxTag[]; foldAt?: number; onJump?: () => void }) {
  const { quote, text } = splitQuestion(question);
  const used = useOutgoingTags(question, tags);
  return (
    <div className="chat-mine-stack">
      {quote && <MessageQuote text={quote} onJump={onJump} />}
      <SentFiles files={files} />
      <SentTags question={question} tags={used} />
      {text && <div className="chat-bubble chat-bubble-mine"><LongMessage limit={foldAt}><QuestionText question={question} text={text} tags={used} /></LongMessage></div>}
    </div>
  );
}

/** An answer that is not finished was not checked, so no address in it can be opened. */
export const UNCHECKED = { pages: [] };

/** The room for the buttons of a question. It has them once its answer is stored, and until then nothing else may stand there, or all below would move. */
function ButtonRoom({ buttons }: { buttons: number }) {
  const reads = useCanRead();
  return (
    <>
      <div className="chat-edit" aria-hidden="true">{Array.from({ length: buttons }, (_, index) => <span key={index} className="size-8" />)}</div>
      {reads && <span className="chat-edit size-8" aria-hidden="true" />}
    </>
  );
}

/** The message being answered: its bubble, then typing dots until words arrive. While it waits for its turn it shows no step, as nothing is done yet. */
export function PendingTurn({ message, waiting = false, foldAt, buttons, onJump }: {
  message: OutgoingMessage;
  waiting?: boolean;
  foldAt?: number;
  /** How many stand beside the question once it is answered, without the one that reads it aloud. */
  buttons: number;
  onJump?: () => void;
}) {
  const mine = useArrival(message.id);
  const bubble = useGrowing(Boolean(message.text), `${message.phase} ${Boolean(message.text)} ${message.steps?.filter(({ lookup }) => lookup).length ?? 0} ${message.opening ?? ''}`);
  return (
    <div className="chat-turn chat-turn-pending">
      <div className="chat-mine" ref={mine}>
        <QuestionBubble question={message.question} files={message.files} tags={message.tags} foldAt={foldAt} onJump={onJump} />
        <ButtonRoom buttons={buttons} />
      </div>
      <DeliveryStatus phase={message.phase} />
      <SpokenStep message={message} />
      {!waiting && <div className="chat-theirs" aria-busy="true">
        <ChatIdentity provider={message.provider} model={message.model} />
        <LiveOpening text={message.opening} />
        <div className="chat-doing">
          <LiveSteps message={message} writing={Boolean(message.text)} />
        </div>
        <ArtifactContext value={WRITING}>
          <AnswerBubbles text={message.text} writing first={bubble} typing={!message.text} dots={<TypingDots />}>
            {(text) => text && <Markdown text={text} streaming citation={noCitation} web={UNCHECKED} />}
          </AnswerBubbles>
        </ArtifactContext>
        {message.text && <LiveStats text={message.text} />}
      </div>}
    </div>
  );
}

/** A question without a stored reply. It stays until it is retried, edited or discarded. */
export function FailedTurn({ message, foldAt, buttons, canRetry, onRetry, onEdit, onDiscard, onJump }: {
  message: FailedMessage;
  foldAt?: number;
  /** As beside the question while it was on its way. */
  buttons: number;
  canRetry: boolean;
  onRetry: () => void;
  /** Not for an answer to a card without words of the person's own: there is nothing to edit, and the card itself can be answered again. */
  onEdit?: () => void;
  onDiscard: () => void;
  /** To what the question quotes. */
  onJump?: () => void;
}) {
  const { t, errorMessage } = useI18n();
  const stopped = message.error === undefined;
  // Files go out again only from the box, where the person reads who gets them.
  const files = Boolean(message.files?.length);
  return (
    <div className="chat-turn" data-chat-failed="">
      <div className="chat-mine"><QuestionBubble question={message.question} files={message.files} tags={message.tags} foldAt={foldAt} onJump={onJump} /><ButtonRoom buttons={buttons} /></div>
      {message.text && (
        <div className="chat-theirs">
          <ChatIdentity provider={message.provider} model={message.model} />
          <ArtifactContext value={UNSTORED}>
            <AnswerBubbles text={message.text} className=" chat-bubble-partial">
              {(text) => <LongMessage limit={foldAt}><Markdown text={text} citation={noCitation} web={UNCHECKED} /></LongMessage>}
            </AnswerBubbles>
          </ArtifactContext>
          <p className="chat-foot chat-foot-note">{t('conversation.partial')}</p>
        </div>
      )}
      <EndedSteps message={message} failed={!stopped} />
      <div className="chat-failure" data-stopped={stopped || undefined}>
        <div role={stopped ? 'status' : 'alert'}>
          <p className="chat-failure-title">
            <CircleAlert aria-hidden="true" />
            {t(stopped ? 'conversation.stopped' : message.phase === 'sending' || wasHeldBack(message) ? 'conversation.notSent' : message.text ? 'conversation.stopped' : 'conversation.noReply')}
          </p>
          {!stopped && <p className="chat-failure-reason">{errorMessage(message.error)}</p>}
          {message.error instanceof ApiError && message.error.code === 'local_guard' && isRuntime(message.provider) && (
            <LoadAnyway provider={message.provider} model={message.model} disabled={!canRetry} onLoaded={files && onEdit ? onEdit : onRetry} />
          )}
        </div>
        <div className="flex items-center gap-1">
          {files && onEdit ? <SendFilesAgain onClick={onEdit} /> : <>
            <Button type="button" size="sm" variant="secondary" disabled={!canRetry} onClick={onRetry}><RotateCcw aria-hidden="true" />{t(message.error instanceof ApiError && message.error.code === 'answer_erased' ? 'find.askAgain' : 'conversation.retry')}</Button>
            {onEdit && <Button type="button" size="sm" variant="ghost" onClick={onEdit}><Pencil aria-hidden="true" />{t('conversation.editMessage')}</Button>}
          </>}
          <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('conversation.discard')} title={t('conversation.discard')} onClick={onDiscard}><X aria-hidden="true" /></Button>
        </div>
      </div>
    </div>
  );
}
