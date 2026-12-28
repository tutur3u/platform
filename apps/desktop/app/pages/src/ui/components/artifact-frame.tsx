import { ChevronRight, Maximize2, Minimize2 } from '@tuturuuu/icons/lucide';
import { useRouter } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@tuturuuu/ui/dialog';
import { type ComponentType, createContext, type KeyboardEvent, type ReactNode, type SVGProps, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useI18n } from '../i18n';
import { stayPut } from '../lib/stay-put';
import './artifact-frame.css';

/** The answer around the things it shows. Without one, a frame still opens and closes, and forgets it. */
export interface Artifacts {
  /** What somebody opened or closed in this answer before. */
  shown?: Record<string, boolean>;
  keep?: (item: string, open: boolean) => void;
  /** Something in the chat is about to grow or shrink; stop following the end. */
  hold?: () => void;
  /** The answer is still being written: the frames look the same, and their buttons wait. */
  live?: boolean;
  /** Where the words around it begin in the answer, when they are only a part of it. */
  at?: number;
}
export const ArtifactContext = createContext<Artifacts | null>(null);

/** Moves what is shown to another place on the page as it is, with everything scrolled as it was. */
function move(host: HTMLElement, to: HTMLElement | null) {
  if (!to || host.parentElement === to) return;
  const scrolled = [host, ...host.querySelectorAll<HTMLElement>('*')].flatMap((element) =>
    element.scrollTop || element.scrollLeft ? [[element, element.scrollLeft, element.scrollTop] as const] : []);
  to.append(host);
  for (const [element, left, top] of scrolled) element.scrollTo(left, top);
}

const REACHED = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, video[controls], audio[controls], [tabindex]';

export interface ArtifactFrameProps {
  /** Unique in the answer and the same on every visit: its kind and place, or `file-` and the ID of a file. Letters, digits and dashes, at most 80. */
  id: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** One line each. What does not fit is cut. */
  title: string;
  note?: string;
  /** Until somebody chooses. */
  start?: 'open' | 'closed';
  /** Buttons for what is shown, there while it is. */
  tools?: ReactNode;
  /**
   * Exists only while it is shown. In place it sets its own height; maximized it has a height to fill, and is moved, not made
   * again. `leave` ends maximized. What handles Escape itself has to stop the event, or Escape ends maximized.
   */
  children: ReactNode | ((full: boolean, leave: () => void) => ReactNode);
}

/** One thing an answer shows, as a line that opens, closes and fills the window. */
export function ArtifactFrame({ id, icon: Icon, title, note, start = 'open', tools, children }: ArtifactFrameProps) {
  const { t } = useI18n();
  const answer = useContext(ArtifactContext);
  const router = useRouter({ warn: false });
  const body = useId();
  const kept = answer?.shown?.[id];
  const [chosen, setChosen] = useState<boolean>();
  const [full, setFull] = useState(false);
  // How it starts is settled once. What is learned later does not open or close it under somebody's eyes.
  const [first] = useState(start === 'open');
  const open = chosen ?? (typeof kept === 'boolean' ? kept : first);
  // What is shown lives in an element of its own, so it can change place without starting again.
  const [host] = useState(() => Object.assign(document.createElement('div'), { className: 'artifact-host' }));
  const line = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const grow = useRef<HTMLButtonElement>(null);
  const shrink = useRef<HTMLButtonElement>(null);
  const escape = useRef<Event>(undefined);

  // Both run before the effects of what is shown, which can measure itself at once.
  const inPlace = useCallback((element: HTMLDivElement | null) => { slot.current = element; move(host, element); }, [host]);
  const onStage = useCallback((element: HTMLDivElement | null) => { stage.current = element; move(host, element); }, [host]);

  const toggle = () => {
    answer?.hold?.();
    const settle = stayPut(line.current);
    flushSync(() => setChosen(!open));
    settle();
    answer?.keep?.(id, !open);
  };
  const enter = () => {
    // The place it leaves keeps its height, so the page behind does not move.
    if (open && slot.current) slot.current.style.minHeight = `${slot.current.offsetHeight}px`;
    host.dataset.full = '';
    setFull(true);
  };
  const leave = useCallback(() => {
    delete host.dataset.full;
    move(host, slot.current);
    if (slot.current) slot.current.style.minHeight = '';
    setFull(false);
  }, [host]);
  useEffect(() => full ? router?.subscribe('onBeforeNavigate', ({ fromLocation, toLocation }) => {
    if (fromLocation?.pathname !== toLocation.pathname) leave();
  }) : undefined, [full, router, leave]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (!full) return;
    // Keys pressed in here are not for the chat, the record or the page behind it. Shortcuts of the whole app still are.
    if (!event.metaKey && !event.ctrlKey && !event.altKey) event.stopPropagation();
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && escape.current === event.nativeEvent) leave();
    if (event.key !== 'Tab' || event.shiftKey || event.defaultPrevented) return;
    const reached = [...stage.current?.parentElement?.querySelectorAll<HTMLElement>(REACHED) ?? []].filter((element) => element.tabIndex >= 0 && element.getClientRects().length);
    if (reached.at(-1) !== event.target) return;
    event.preventDefault();
    reached[0]?.focus();
  };

  const shown = open || full;
  const words = <>
    <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    <span className="truncate">{title}</span>
    {note && <span className="shrink-0 text-muted-foreground text-xs tabular-nums">{note}</span>}
  </>;
  return (
    <div data-artifact={id} data-open={open || undefined} className="artifact" onKeyDown={onKeyDown}>
      <div ref={line} className="artifact-line">
        <button type="button" className="artifact-toggle" aria-expanded={open} aria-controls={body} disabled={answer?.live} onClick={toggle}>
          <ChevronRight aria-hidden="true" className="artifact-arrow size-3.5 shrink-0 text-muted-foreground" />{words}
        </button>
        {!answer?.live && <>
          {open && !full && tools}
          <Button ref={grow} type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label={t('artifact.maximize')} title={t('artifact.maximize')} onClick={enter}><Maximize2 aria-hidden="true" /></Button>
        </>}
      </div>
      <div ref={inPlace} id={body} className="artifact-slot" hidden={!open} />
      {shown && createPortal(typeof children === 'function' ? children(full, leave) : children, host)}
      <Dialog open={full} onOpenChange={(next) => { if (!next) leave(); }}>
        <DialogContent presentation="fullscreen" showCloseButton={false} aria-describedby={undefined} className="flex-col" data-artifact-full={id}
          onOpenAutoFocus={(event) => { event.preventDefault(); shrink.current?.focus({ preventScroll: true }); }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // What ended it can have sent the keyboard somewhere else already, such as to a card in the chat.
            if (!document.activeElement || document.activeElement === document.body) grow.current?.focus({ preventScroll: true });
          }}
          // What is shown is not inside the dialog for React, so every press on it would count as one outside.
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            // This comes before what is shown hears of the key. If that has a use for it, it stops the event on its way to the frame.
            event.preventDefault();
            escape.current = event;
            if (!stage.current?.parentElement?.contains(event.target as Node)) leave();
          }}>
          <div className="artifact-head">
            <DialogTitle className="flex min-w-0 flex-1 items-center gap-2 font-medium text-sm">{words}</DialogTitle>
            {tools}
            <Button ref={shrink} type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={t('artifact.restore')} title={t('artifact.restore')} onClick={leave}><Minimize2 aria-hidden="true" /></Button>
          </div>
          <div ref={onStage} className="artifact-stage" />
        </DialogContent>
      </Dialog>
    </div>
  );
}
