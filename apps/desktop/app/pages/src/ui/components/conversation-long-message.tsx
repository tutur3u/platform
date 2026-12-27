import { ChevronDown } from '@tuturuuu/icons/lucide';
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useI18n } from '../i18n';

/** Folding saves nothing for a message that barely passes the limit. */
const SLACK = 1.25;

/** Folds a message taller than `limit` behind Read more. `end` marks its last line for view tracking. */
export function LongMessage({ limit, initiallyOpen = false, end, onToggle, children }: {
  limit?: number;
  initiallyOpen?: boolean;
  end?: RefObject<HTMLSpanElement | null>;
  onToggle?: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const frame = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(initiallyOpen);
  const [long, setLong] = useState(false);
  const [toggled, setToggled] = useState(false);
  useLayoutEffect(() => {
    const element = content.current;
    if (!element || !limit) return setLong(false);
    const measure = () => setLong(element.offsetHeight > limit * SLACK);
    measure();
    // Markdown, fonts and diagrams settle after the first paint.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [limit]);

  const folded = long && !open;
  const toggle = () => {
    onToggle?.();
    setToggled(true);
    setOpen(!open);
    if (!open) return;
    requestAnimationFrame(() => {
      const message = frame.current;
      const viewport = message?.closest('[data-chat-viewport]');
      // Folding from the end would leave the reader in a later message.
      if (message && viewport && message.getBoundingClientRect().top < viewport.getBoundingClientRect().top) {
        message.scrollIntoView({ block: 'start' });
      }
    });
  };

  return (
    <>
      <div ref={frame} id={id} className="chat-fold" data-folded={folded || undefined}
        data-clip={long || (limit && !open) ? '' : undefined} data-toggled={toggled || undefined}
        // Capped before it is measured, so a long message never flashes at full height.
        style={long ? { height: open ? 'auto' : limit } : limit && !open ? { maxHeight: limit * SLACK } : undefined}
        onFocus={(event) => {
          // Tabbing into a hidden link shows it instead of scrolling the fold.
          if (folded && event.target.getBoundingClientRect().bottom > event.currentTarget.getBoundingClientRect().bottom) {
            onToggle?.();
            setOpen(true);
          }
        }}>
        <div ref={content}>
          {children}
          <span ref={end} className="chat-message-end" aria-hidden="true" />
        </div>
      </div>
      {long && (
        <button type="button" className="chat-fold-toggle" aria-expanded={open} aria-controls={id} onClick={toggle}>
          {t(open ? 'conversation.showLess' : 'conversation.readMore')}
          <ChevronDown aria-hidden="true" className={open ? 'rotate-180' : undefined} />
        </button>
      )}
    </>
  );
}
