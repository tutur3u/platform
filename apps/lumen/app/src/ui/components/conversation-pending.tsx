import { Check, CircleAlert, Clock, Pencil, RotateCcw, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../i18n';
import type { ActivityStep } from '../../chat/types';
import { StepList } from './chat-activity';
import { ChatIdentity } from './chat-identity';
import { LongMessage } from './conversation-long-message';
import { MessageQuote } from './conversation-quote';
import { splitQuestion } from './conversation-text';
import { Markdown } from './markdown';

/** A question on its way. `sent` means Lumen accepted it; the reply may not have started. */
export interface OutgoingMessage {
  id: string;
  question: string;
  /** The turn this question rewrites; that turn and later ones are stored until the new reply is. */
  replace?: string;
  provider: string;
  model: string;
  steps?: ActivityStep[];
  phase: 'sending' | 'sent';
  text: string;
  /** The stored turn that takes this message's place once the thread shows it. */
  replyId?: string;
}

export interface FailedMessage extends OutgoingMessage {
  /** Absent when the reader stopped the reply. */
  error?: unknown;
}

/** Numbers in an unfinished reply have no stored sources to lead to yet. */
const noCitation = () => undefined;

export function TypingDots() {
  return <span className="chat-typing" aria-hidden="true"><span /><span /><span /></span>;
}

export function DeliveryStatus({ phase }: { phase: OutgoingMessage['phase'] }) {
  const { t } = useI18n();
  const Icon = phase === 'sending' ? Clock : Check;
  return (
    <p className="chat-status" data-phase={phase}>
      <Icon aria-hidden="true" />{t(phase === 'sending' ? 'conversation.sending' : 'conversation.sent')}
    </p>
  );
}

function OutgoingBubble({ question, foldAt }: { question: string; foldAt?: number }) {
  const { quote, text } = splitQuestion(question);
  return (
    <div className="chat-mine-stack">
      {quote && <MessageQuote text={quote} />}
      <div className="chat-bubble chat-bubble-mine"><LongMessage limit={foldAt}><Markdown text={text} /></LongMessage></div>
    </div>
  );
}

/** The message being answered: its bubble, then typing dots until words arrive. */
export function PendingTurn({ message, foldAt }: { message: OutgoingMessage; foldAt?: number }) {
  return (
    <div className="chat-turn chat-turn-pending">
      <div className="chat-mine">
        <OutgoingBubble question={message.question} foldAt={foldAt} />
      </div>
      <DeliveryStatus phase={message.phase} />
      <div className="chat-theirs" aria-busy="true">
        <ChatIdentity provider={message.provider} model={message.model} />
        {message.steps?.length ? <StepList steps={message.steps} /> : null}
        <div className="chat-bubble chat-bubble-theirs" data-typing={!message.text || undefined}>
          {message.text && <Markdown text={message.text} streaming citation={noCitation} />}
          <TypingDots />
        </div>
      </div>
    </div>
  );
}

/** A question without a stored reply. It stays until it is retried, edited or discarded. */
export function FailedTurn({ message, foldAt, canRetry, onRetry, onEdit, onDiscard }: {
  message: FailedMessage;
  foldAt?: number;
  canRetry: boolean;
  onRetry: () => void;
  onEdit: () => void;
  onDiscard: () => void;
}) {
  const { t, errorMessage } = useI18n();
  const stopped = message.error === undefined;
  return (
    <div className="chat-turn" data-chat-failed="">
      <div className="chat-mine"><OutgoingBubble question={message.question} foldAt={foldAt} /></div>
      {message.text && (
        <div className="chat-theirs">
          <ChatIdentity provider={message.provider} model={message.model} />
          <div className="chat-bubble chat-bubble-theirs chat-bubble-partial">
            <LongMessage limit={foldAt}><Markdown text={message.text} citation={noCitation} /></LongMessage>
          </div>
          <p className="chat-foot chat-foot-note">{t('conversation.partial')}</p>
        </div>
      )}
      {message.steps?.length ? <StepList steps={message.steps} /> : null}
      <div className="chat-failure" data-stopped={stopped || undefined}>
        <div role={stopped ? 'status' : 'alert'}>
          <p className="chat-failure-title">
            <CircleAlert aria-hidden="true" />
            {t(stopped ? 'conversation.stopped' : message.phase === 'sending' ? 'conversation.notSent' : 'conversation.noReply')}
          </p>
          {!stopped && <p className="chat-failure-reason">{errorMessage(message.error)}</p>}
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" size="sm" variant="secondary" disabled={!canRetry} onClick={onRetry}><RotateCcw aria-hidden="true" />{t('conversation.retry')}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={onEdit}><Pencil aria-hidden="true" />{t('conversation.editMessage')}</Button>
          <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('conversation.discard')} title={t('conversation.discard')} onClick={onDiscard}><X aria-hidden="true" /></Button>
        </div>
      </div>
    </div>
  );
}
