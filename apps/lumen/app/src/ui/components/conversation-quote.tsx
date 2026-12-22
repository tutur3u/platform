import { Reply, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../i18n';

/** The message a question replies to, above its bubble. It leads back to the reply when that is in the thread. */
export function MessageQuote({ text, onJump }: { text: string; onJump?: () => void }) {
  const { t } = useI18n();
  const words = <><Reply aria-hidden="true" /><span className="sr-only">{t('conversation.replyingTo')}</span><span className="chat-quote-text">{text}</span></>;
  return onJump
    ? <button type="button" className="chat-quote" title={t('conversation.showQuoted')} onClick={onJump}>{words}</button>
    : <div className="chat-quote">{words}</div>;
}

/** What the composer is about to reply to or edit, with a way out. */
export function ComposerContext({ label, text, clearLabel, onClear }: { label: string; text?: string; clearLabel: string; onClear: () => void }) {
  return (
    <div className="chat-context">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-xs">{label}</p>
        {text && <p className="truncate text-muted-foreground text-sm" title={text}>{text}</p>}
      </div>
      <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={clearLabel} title={clearLabel} onClick={onClear}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
