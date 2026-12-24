import { ArrowUp, Paperclip, Square } from '@tuturuuu/icons/lucide';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { type RefObject, type SetStateAction, useRef } from 'react';
import { chatQuery, needsStudioReview } from '../chat-api';
import { type ChatFile, takesFiles } from '../chat-files';
import { useI18n } from '../i18n';
import { type BoxTag, withoutTag } from '../lib/box-tags';
import type { TalkPlace } from '../talk-place';
import type { ProviderInfo } from '../types';
import { useClosed } from '../web-state';
import type { ChatDetail, ChatScope, ThinkingMode } from '../../chat/types';
import { StudioPicker } from './studio';
import { ThinkingPicker } from './chat-activity';
import { ChatInput } from './chat-input';
import { ChatModel } from './chat-model';
import { type ShownTag, TagRow } from './chat-tags';
import { ComposerContext } from './conversation-quote';
import { questionRoom, remainingForTranscript } from './conversation-text';
import { FilesRow } from './files/chat-file';
import { VoiceControls } from './voice-controls';
import { WebKept, WebSwitch } from './web-switch';

export interface Draft {
  text: string;
  /** The words this message replies to. */
  quote?: string;
  /** The turn this message rewrites. */
  editing?: string;
  files?: ChatFile[];
  /** What was chosen with @. Those whose words are gone from the text do not count. */
  tags?: BoxTag[];
}

const NO_TAGS: BoxTag[] = [];

/** Where the next message is written, with the model that will answer it in a single picker. */
export function ChatComposer({ reviewedStudio, onStudioReview, threadId, talk, thinking, onThinking, ref, id, draft, shown, ended, followUp, busy, locked, canSend, reading, provider, model, scope, onChange, onFiles, onAppend, onSend, onNew, adds, onStop, onChoose }: {
  reviewedStudio: ChatDetail['studio'];
  onStudioReview: (studio: ChatDetail['studio']) => void;
  threadId: string;
  /** Where a talk stands while it takes the place of this box. */
  talk: TalkPlace;
  thinking: ThinkingMode;
  onThinking: (value: ThinkingMode) => void;
  ref: RefObject<HTMLTextAreaElement | null>;
  id: string;
  draft: Draft;
  /** The tags of these words, with their names. */
  shown: readonly ShownTag[];
  /** Something tagged before is outside of what the chat is limited to now. */
  ended?: boolean;
  followUp: boolean;
  busy: boolean;
  /** The model cannot change during a reply or a save. */
  locked: boolean;
  canSend: boolean;
  provider?: ProviderInfo;
  model: string;
  scope: ChatScope;
  onChange: (draft: SetStateAction<Draft>) => void;
  /** Pasted or picked. */
  onFiles: (files: File[]) => void;
  /** Files on their way into the draft. */
  reading: boolean;
  onAppend: (text: string) => void;
  onSend: () => void;
  onNew: (words: string) => void;
  /** A reply is on its way, and what is in the box can still go with its question. */
  adds: boolean;
  onStop: () => void;
  onChoose: (provider: string, model: string) => void;
}) {
  const { t } = useI18n();
  const current = useQueryClient().getQueryData(chatQuery(threadId).queryKey);
  const needsReview = Boolean(current && needsStudioReview(reviewedStudio, current.studio));
  const kept = useClosed()(provider?.id);
  const formId = `${id}-send`;
  const sendLabel = t(draft.editing ? 'chat.resend' : 'chat.send');
  const stopLabel = t('conversation.stop');
  const cancelEdit = () => { onChange({ text: '' }); ref.current?.focus(); };
  const picker = useRef<HTMLInputElement>(null);
  const files = draft.files ?? [];
  const room = questionRoom(draft.quote);
  const write = (text: string, next: ChatFile[]) => onChange({ ...draft, text, files: next });
  const cancelReply = () => { onChange({ ...draft, quote: undefined }); ref.current?.focus(); };
  return (
    <div className="chat-composer @container">
      {draft.editing && <ComposerContext label={t('conversation.editing')} clearLabel={t('chat.cancelEdit')} onClear={cancelEdit} />}
      {draft.quote && <ComposerContext label={t('conversation.replyingTo')} text={draft.quote} clearLabel={t('conversation.cancelReply')} onClear={cancelReply} />}
      <FilesRow files={files} reading={reading} provider={provider} model={model} blocked={!takesFiles(scope)}
        onRemove={(file) => { onChange({ ...draft, files: files.filter((item) => item !== file) }); ref.current?.focus(); }}
        back={{ draft: draft.text, room, write: (text, next) => { write(text, next); ref.current?.focus(); } }} />
      <TagRow shown={shown} ended={ended} onRemove={(tag) => { onChange((now) => ({ ...now, ...withoutTag(now.text, now.tags ?? [], tag) })); ref.current?.focus(); }} />
      <ChatInput ref={ref} formId={formId} value={draft.text} onFiles={onFiles} files={files} onWrite={write} room={room} followUp={followUp}
        tags={draft.tags ?? NO_TAGS} onTags={(tags) => onChange((now) => ({ ...now, tags }))} scope={scope} chat={threadId}
        onChange={(text) => onChange((now) => ({ ...now, text }))} onSend={kept ? () => {} : onSend} onNew={onNew}
        onEscape={draft.quote ? cancelReply : draft.editing ? cancelEdit : undefined} />
      <WebKept provider={provider?.id} />
      <div className="chat-composer-bar">
        <ChatModel id={id} provider={provider} model={model} disabled={locked} onChoose={onChoose} />
        <WebSwitch provider={provider} model={model} scope={scope} disabled={locked} />
        <div className="chat-composer-actions">
          <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={t('files.add')} title={t('files.add')} onClick={() => picker.current?.click()}><Paperclip aria-hidden="true" /></Button>
          <input ref={picker} type="file" multiple hidden onChange={(event) => { onFiles([...event.target.files ?? []]); event.target.value = ''; }} />
          <StudioPicker reviewed={reviewedStudio} onReview={onStudioReview} threadId={threadId} disabled={locked} />
          <ThinkingPicker value={thinking} onChange={onThinking} disabled={locked} />
          <VoiceControls threadId={threadId} place={talk} review={needsReview} room={remainingForTranscript(draft.text, draft.quote)} disabled={locked} onText={onAppend} />
          {adds && <Button key="add" size="icon" variant="secondary" className="size-8 shrink-0" type="submit" form={formId} aria-label={t('conversation.addMore')} title={t('conversation.addMore')}><ArrowUp aria-hidden="true" /></Button>}
          {busy
            ? <Button key="stop" size="icon" className="chat-submit size-8 shrink-0" type="button" aria-label={stopLabel} title={stopLabel} onClick={onStop}>
                <Square aria-hidden="true" className="fill-current" />
              </Button>
            : <Button key="send" size="icon" className="chat-submit size-8 shrink-0" type="submit" form={formId} disabled={!canSend || kept} aria-label={sendLabel} title={sendLabel}>
                <ArrowUp aria-hidden="true" />
              </Button>}
        </div>
      </div>
    </div>
  );
}
