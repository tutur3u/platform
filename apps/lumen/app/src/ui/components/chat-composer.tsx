import { ArrowUp, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { RefObject } from 'react';
import { useI18n } from '../i18n';
import type { ProviderInfo } from '../types';
import type { ChatDetail, ThinkingMode } from '../../chat/types';
import { StudioPicker } from './studio';
import { ThinkingPicker } from './chat-activity';
import { ChatInput } from './chat-input';
import { ComposerContext } from './conversation-quote';
import { questionRoom, remainingForTranscript } from './conversation-text';
import { ModelPicker } from './model-picker';
import { ProviderMark } from './provider-mark';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { VoiceControls } from './voice-controls';

export interface Draft {
  text: string;
  /** The words this message replies to. */
  quote?: string;
  /** The turn this message rewrites. */
  editing?: string;
}

/** Where the next message is written, with the model that will answer it in a single picker. */
export function ChatComposer({ reviewedStudio, onStudioReview, threadId, thinking, onThinking, ref, id, draft, followUp, busy, locked, canSend, providers, provider, model, onChange, onAppend, onSend, onStop, onProvider, onModel, onSetup }: {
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
  providers: ProviderInfo[];
  provider?: ProviderInfo;
  model: string;
  onChange: (draft: Draft) => void;
  onAppend: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  onProvider: (id: string) => void;
  onModel: (model: string) => void;
  onSetup: () => void;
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
        {provider ? (
          <fieldset disabled={locked} className="chat-model">
            <ModelPicker key={provider.id} compact id={id} provider={provider} value={model} onChange={onModel}
              providerChoice={{
                mark: <ProviderMark provider={provider.id} size={16} />,
                menu: (
                  <div className="border-b p-2">
                    <Select value={provider.id} disabled={locked} onValueChange={onProvider}>
                      <SelectTrigger className="w-full" aria-label={t('generate.provider')}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {providers.map((item) => (
                          <SelectItem key={item.id} value={item.id} title={item.label}>
                            <span className="inline-flex items-center gap-2"><ProviderMark provider={item.id} size={16} />{item.label}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ),
              }}
            />
          </fieldset>
        ) : <Button variant="ghost" size="sm" type="button" className="min-w-0 shrink" onClick={onSetup}>
          <span className="truncate">{t('chat.setUpModel')}</span>
        </Button>}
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
