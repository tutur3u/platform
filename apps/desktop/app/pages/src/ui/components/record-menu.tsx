import { MessageSquarePlus, MoreHorizontal, PanelRightOpen } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { createContext, type ReactNode, useContext, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { chatAbout } from '../window-chat';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';

/** Which row, where the menu stands, and what gets the keyboard back. */
interface At { id: string; x: number; y: number; from?: HTMLElement }
const Show = createContext<((at: At) => void) | undefined>(undefined);

/** One menu for all rows of a list: from the button of a row, and with a right-click anywhere on it. Rows carry `data-record-row`. */
export function RecordMenus({ onOpen, children }: { onOpen: (id: string) => void; children: ReactNode }) {
  const { t } = useI18n();
  const [at, setAt] = useState<At>();
  const spot = useRef<HTMLSpanElement>(null);
  /** What was chosen opens once the menu is gone and the keyboard is back where closing leads to again. */
  const next = useRef<() => void>(undefined);
  const from = useRef<HTMLElement>(undefined);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    if (!at) return;
    spot.current?.style.setProperty('left', `${at.x}px`);
    spot.current?.style.setProperty('top', `${at.y}px`);
    from.current = at.from;
    setShown(true);
  }, [at]);
  return (
    <Show value={setAt}>
      <div className="contents" onContextMenu={(event) => {
        const target = event.target as Element;
        const row = target.closest<HTMLElement>('[data-record-row]');
        // Where somebody writes or follows a link, the browser's own menu has more to offer.
        if (!row || event.defaultPrevented || target.closest('input, textarea, select, a[href], [contenteditable="true"]')) return;
        event.preventDefault();
        // The menu key of a keyboard names no place.
        const box = event.clientX || event.clientY ? undefined : target.getBoundingClientRect();
        setAt({ id: row.dataset.recordRow!, x: box ? box.left : event.clientX, y: box ? box.bottom : event.clientY, from: row.querySelector<HTMLElement>('.row-title') ?? undefined });
      }}>{children}</div>
      <DropdownMenu open={shown} onOpenChange={(open) => { if (!open) setShown(false); }}>
        <DropdownMenuTrigger asChild><span ref={spot} aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed size-0" /></DropdownMenuTrigger>
        <DropdownMenuContent align="start" aria-label={t('records.actions')} onCloseAutoFocus={(event) => {
          event.preventDefault();
          from.current?.focus({ preventScroll: true });
          next.current?.();
          next.current = undefined;
        }}>
          <DropdownMenuItem onSelect={() => { next.current = () => onOpen(at!.id); }}><PanelRightOpen aria-hidden="true" />{t('about.open')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { next.current = () => chatAbout({ type: 'record', id: at!.id }); }}><MessageSquarePlus aria-hidden="true" />{t('about.do')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Show>
  );
}

/** Seen on the row under the pointer or with the keyboard, and always on a touch screen. */
export function RowMenuButton({ id, title, className }: { id: string; title: string; className?: string }) {
  const { t } = useI18n();
  const show = useContext(Show);
  if (!show) return null;
  const label = t('about.menu', { name: title || t('records.untitled') });
  return (
    <Button type="button" size="icon" variant="ghost" aria-haspopup="menu" aria-label={label} title={label}
      className={cn('relative z-1 size-7 shrink-0 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100', className)}
      onClick={(event) => {
        event.stopPropagation();
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        show({ id, x: left, y: bottom, from: event.currentTarget });
      }}><MoreHorizontal aria-hidden="true" /></Button>
  );
}
