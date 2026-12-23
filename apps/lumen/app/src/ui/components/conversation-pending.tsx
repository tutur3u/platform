import { Check, CheckCheck, CircleAlert, Clock, Pencil, RotateCcw, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { stoppedBeforeSending } from '../../generate/chosen-model';
import { ApiError } from '../api';
import type { ChatFile } from '../chat-files';
import { useI18n } from '../i18n';
import type { ActivityStep, ChatThinking, ThinkingMode } from '../../chat/types';
import type { Progress } from '../lib/step-rows';
import { LiveStats } from './answer-stats';
import { ArtifactContext } from './artifact-frame';
import { ChatIdentity } from './chat-identity';
import { useArrival, useGrowing } from './chat-motion';
import { LongMessage } from './conversation-long-message';
import { isRuntime, LoadAnyway } from './load-anyway';
import { MessageQuote } from './conversation-quote';
import { splitQuestion } from './conversation-text';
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
  provider: string;
  model: string;
  mode?: ThinkingMode;
  steps?: ActivityStep[];
  /** When the page saw what of it. */
  progress?: Progress;
  /** What the model returned of its thinking so far; `until` is when the first word of the answer came. */
  thinking?: Pick<ChatThinking, 'text' | 'kind'> & { since: number; until?: number };
  phase: 'sending' | 'sent' | 'read';
  text: string;
  /** The stored turn that takes this message's place once the thread shows it. */
  replyId?: string;
}

export interface FailedMessage extends OutgoingMessage {
  /** Absent when the reader stopped the reply. */
  error?: unknown;
}

/** Lumen accepted the question and then held it back: its key or its model could not be used any more. A research plan may have gone out before. */
const heldBack = ({ error, steps }: FailedMessage) => error instanceof ApiError && !steps?.some(({ kind }) => kind === 'outline')
  && (stoppedBeforeSending(error.code) || ['chat_model_none', 'chat_model_changed', 'chat_model_gone'].includes(error.code));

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

export function QuestionBubble({ question, files = [], foldAt, onJump }: { question: string; files?: readonly ChatFile[]; foldAt?: number; onJump?: () => void }) {
  const { quote, text } = splitQuestion(question);
  return (
    <div className="chat-mine-stack">
      {quote && <MessageQuote text={quote} onJump={onJump} />}
      <SentFiles files={files} />
      {text && <div className="chat-bubble chat-bubble-mine"><LongMessage limit={foldAt}><Markdown text={text} /></LongMessage></div>}
    </div>
  );
}

/** The message being answered: its bubble, then typing dots until words arrive. */
export function PendingTurn({ message, foldAt, onJump }: { message: OutgoingMessage; foldAt?: number; onJump?: () => void }) {
  const mine = useArrival(message.id);
  const bubble = useGrowing(Boolean(message.text), `${message.phase} ${Boolean(message.text)}`);
  return (
    <div className="chat-turn chat-turn-pending">
      <div className="chat-mine" ref={mine}>
        <QuestionBubble question={message.question} files={message.files} foldAt={foldAt} onJump={onJump} />
      </div>
      <DeliveryStatus phase={message.phase} />
      <SpokenStep message={message} />
      <div className="chat-theirs" aria-busy="true">
        <ChatIdentity provider={message.provider} model={message.model} />
        <div className="chat-doing">
          <LiveSteps message={message} writing={Boolean(message.text)} />
        </div>
        <div className="chat-bubble chat-bubble-theirs" ref={bubble} data-typing={!message.text || undefined}>
          {message.text && <ArtifactContext value={WRITING}><Markdown text={message.text} streaming citation={noCitation} /></ArtifactContext>}
          <TypingDots />
        </div>
        {message.text && <LiveStats text={message.text} />}
      </div>
    </div>
  );
}

/** A question without a stored reply. It stays until it is retried, edited or discarded. */
export function FailedTurn({ message, foldAt, canRetry, onRetry, onEdit, onDiscard, onJump }: {
  message: FailedMessage;
  foldAt?: number;
  canRetry: boolean;
  onRetry: () => void;
  onEdit: () => void;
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
      <div className="chat-mine"><QuestionBubble question={message.question} files={message.files} foldAt={foldAt} onJump={onJump} /></div>
      {message.text && (
        <div className="chat-theirs">
          <ChatIdentity provider={message.provider} model={message.model} />
          <div className="chat-bubble chat-bubble-theirs chat-bubble-partial">
            <LongMessage limit={foldAt}><ArtifactContext value={UNSTORED}><Markdown text={message.text} citation={noCitation} /></ArtifactContext></LongMessage>
          </div>
          <p className="chat-foot chat-foot-note">{t('conversation.partial')}</p>
        </div>
      )}
      <EndedSteps message={message} failed={!stopped} />
      <div className="chat-failure" data-stopped={stopped || undefined}>
        <div role={stopped ? 'status' : 'alert'}>
          <p className="chat-failure-title">
            <CircleAlert aria-hidden="true" />
            {t(stopped ? 'conversation.stopped' : message.phase === 'sending' || heldBack(message) ? 'conversation.notSent' : message.text ? 'conversation.stopped' : 'conversation.noReply')}
          </p>
          {!stopped && <p className="chat-failure-reason">{errorMessage(message.error)}</p>}
          {message.error instanceof ApiError && message.error.code === 'local_guard' && isRuntime(message.provider) && (
            <LoadAnyway provider={message.provider} model={message.model} disabled={!canRetry} onLoaded={files ? onEdit : onRetry} />
          )}
        </div>
        <div className="flex items-center gap-1">
          {files ? <SendFilesAgain onClick={onEdit} /> : <>
            <Button type="button" size="sm" variant="secondary" disabled={!canRetry} onClick={onRetry}><RotateCcw aria-hidden="true" />{t('conversation.retry')}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={onEdit}><Pencil aria-hidden="true" />{t('conversation.editMessage')}</Button>
          </>}
          <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('conversation.discard')} title={t('conversation.discard')} onClick={onDiscard}><X aria-hidden="true" /></Button>
        </div>
      </div>
    </div>
  );
}
