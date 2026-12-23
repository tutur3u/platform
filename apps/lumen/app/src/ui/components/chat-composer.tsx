import { ArrowUp, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { RefObject } from 'react';
import { useI18n } from '../i18n';
import type { ProviderInfo } from '../types';
import type { ChatDetail, ThinkingMode } from '../../chat/types';
import { StudioPicker } from './studio';
import { ThinkingPicker } from './chat-activity';
import { ChatInput } from './chat-input';
import { ChatModel } from './chat-model';
import { ComposerContext } from './conversation-quote';
import { questionRoom, remainingForTranscript } from './conversation-text';
import { VoiceControls } from './voice-controls';

export interface Draft {
  text: string;
  /** The words this message replies to. */
  quote?: string;
  /** The turn this message rewrites. */
  editing?: string;
}

/** Where the next message is written, with the model that will answer it in a single picker. */
export function ChatComposer({ reviewedStudio, onStudioReview, threadId, thinking, onThinking, ref, id, draft, followUp, busy, locked, canSend, provider, model, onChange, onAppend, onSend, onStop, onChoose }: {
  reviewedStudio: ChatDetail['studio'];
  onStudioReview: (studio: ChatDetail['studio']) => void;
  threadId: string;
  thinking: ThinkingMode;
  onThinking: (value: ThinkingMode) => void;
  ref: RefObject<HTMLTextAreaElement | null>;
  id: string;
  draft: Draft;
  followUp: boolean;
  busy: boolean;
  /** The model cannot change during a reply or a save. */
  locked: boolean;
  canSend: boolean;
  provider?: ProviderInfo;
  model: string;
  onChange: (draft: Draft) => void;
  onAppend: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  onChoose: (provider: string, model: string) => void;
}) {
  const { t } = useI18n();
  const formId = `${id}-send`;
  const sendLabel = t(draft.editing ? 'chat.resend' : 'chat.send');
  const stopLabel = t('conversation.stop');
  const cancelEdit = () => { onChange({ text: '' }); ref.current?.focus(); };
  const cancelReply = () => { onChange({ ...draft, quote: undefined }); ref.current?.focus(); };
  return (
    <div className="chat-composer @container">
      {draft.editing && <ComposerContext label={t('conversation.editing')} clearLabel={t('chat.cancelEdit')} onClear={cancelEdit} />}
      {draft.quote && <ComposerContext label={t('conversation.replyingTo')} text={draft.quote} clearLabel={t('conversation.cancelReply')} onClear={cancelReply} />}
      <ChatInput ref={ref} formId={formId} value={draft.text} room={questionRoom(draft.quote)} followUp={followUp}
        onChange={(text) => onChange({ ...draft, text })} onSend={onSend}
        onEscape={draft.quote ? cancelReply : draft.editing ? cancelEdit : undefined} />
      <div className="chat-composer-bar">
        <ChatModel id={id} provider={provider} model={model} disabled={locked} onChoose={onChoose} />
        <div className="chat-composer-actions">
          <StudioPicker reviewed={reviewedStudio} onReview={onStudioReview} threadId={threadId} disabled={locked} />
          <ThinkingPicker value={thinking} onChange={onThinking} disabled={locked} />
          <VoiceControls room={remainingForTranscript(draft.text, draft.quote)} disabled={locked} onText={onAppend} />
          {busy
            ? <Button key="stop" size="icon" className="chat-submit size-8 shrink-0" type="button" aria-label={stopLabel} title={stopLabel} onClick={onStop}>
                <Square aria-hidden="true" className="fill-current" />
              </Button>
            : <Button key="send" size="icon" className="chat-submit size-8 shrink-0" type="submit" form={formId} disabled={!canSend} aria-label={sendLabel} title={sendLabel}>
                <ArrowUp aria-hidden="true" />
              </Button>}
        </div>
      </div>
    </div>
  );
}
