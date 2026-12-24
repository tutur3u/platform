import { X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useEffect, useRef } from 'react';
import { useI18n } from '../i18n';

/** How long a line stays when nobody presses it. Only time in which Lumen is in front counts. */
const SECONDS = 30;

/** One quiet line at the bottom of the page, clear of the chat button in its corner. It takes no focus. */
export function QuietLine({ children, action, later, onAction, onClose }: {
  children: ReactNode; action: string; onAction: () => void; onClose: () => void;
  /** A word to close it with, in place of the cross. For words that end as sentences. */
  later?: string;
}) {
  const { t } = useI18n();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    let left = SECONDS;
    const timer = setInterval(() => { if (document.hasFocus() && --left <= 0) close.current(); }, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div role="status" data-moved={later ? '' : undefined} className="flex shrink-0 items-center gap-1 border-t py-1 pr-20 pl-4 text-muted-foreground text-xs">
      <span className="min-w-0 wrap-anywhere">{children}{!later && ' ·'}</span>
      <Button size="sm" variant="link" className="h-7 px-1 text-xs" onClick={() => { onClose(); onAction(); }}>{action}</Button>
      {later ? <Button size="sm" variant="link" className="h-7 px-1 text-xs" onClick={onClose}>{later}</Button>
        : <Button size="icon" variant="ghost" className="size-7 shrink-0" aria-label={t('app.close')} onClick={onClose}><X aria-hidden="true" className="size-3.5" /></Button>}
    </div>
  );
}
