import { AppWindow, Fullscreen, Maximize2, Minimize2, PanelRight, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@tuturuuu/ui/sheet';
import { cn } from '@tuturuuu/utils/format';
import {
  createContext, type KeyboardEvent, type PointerEvent, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { closeBubble } from '../bubble';
import { isWriting } from '../graph-fullscreen';
import { escapeLarge } from '../large-chat';
import { useI18n } from '../i18n';
import { growsBack } from '../lib/grow';
import { holdPlace } from '../lib/hold-place';
import { leavePicture, MOTION, mayMove } from '../lib/motion';
import { clampWidth, nextMode, OPEN_MODES, type OpenMode } from '../lib/record-size';
import { recordTrail } from '../lib/record-trail';
import { setRecordFull, setRecordSize, useRecordFull, useRecordSize } from '../record-mode';

const PHONE = 640;
const DOCK = 1024;
/** From this width on, a side pane has room for all buttons beside the name of the dataset. */
const ROOMY = 480;
const FRAME = '[data-record-frame]';
export const MODE_ICONS = { near: Fullscreen, dialog: AppWindow, pane: PanelRight } satisfies Record<OpenMode, unknown>;

const onResize = (listener: () => void) => {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
};
const useViewport = () => useSyncExternalStore(onResize, () => window.innerWidth, () => DOCK);

interface Frame { phone: boolean; /** A side pane without room for every button. */ narrow: boolean; mode: OpenMode; full: boolean; change: (mode: OpenMode, full?: boolean) => void; close: () => void }
const FrameContext = createContext<Frame | null>(null);
const useFrame = () => useContext(FrameContext)!;
/** Whether the buttons that can wait belong in the menu. */
export const useNarrowFrame = () => useFrame().narrow;

const PLACES: Record<OpenMode | 'full', string> = {
  full: 'inset-0 right-(--chat-dock,0px) h-auto w-auto border-0',
  near: 'inset-4 right-[calc(1rem+var(--chat-dock,0px))] mx-auto h-auto w-auto max-w-[100rem] rounded-xl border lg:inset-6 lg:right-[calc(1.5rem+var(--chat-dock,0px))]',
  dialog: 'inset-0 right-(--chat-dock,0px) m-auto h-[min(85dvh,56rem)] w-[min(48rem,calc(100vw-2rem))] rounded-xl border',
  pane: 'inset-y-0 right-(--chat-dock,0px) h-full border-l',
};

/** What can lie over a record. A picture of the record would cover it. */
const OVER_RECORD = '.chat-window, [role="menu"], [role="listbox"], [role="alertdialog"], [data-slot="dialog-content"]';
/** Changes how the record stands, and leaves a picture of it as it was. */
const withPicture = (change: () => void) => document.querySelector(OVER_RECORD) ? change() : leavePicture('record', change);

/** Where to return to when the record closes. Opening one record from another keeps the first place. */
let opener: HTMLElement | undefined;

/** How many cover the page. A new record can be made over an open one. */
let covers = 0;

/**
 * Makes the page behind unreachable, except messages, which can hold an Undo, and the small chat window, which can ask
 * about the record. A record from that chat covers other records too, and the chat itself unless it stands beside it.
 */
function useCover(on: boolean, over: boolean, chat: boolean) {
  useEffect(() => {
    const root = document.getElementById('root');
    if (!on || !root) return;
    const messages = `[data-sonner-toaster], section[aria-relevant]${chat ? '' : ', [data-chat-window]'}`;
    const covered: Element[] = [];
    const cover = (parent: Element) => {
      for (const child of parent.children) {
        if (child.hasAttribute('inert') || child.matches(messages)) continue;
        if (child.querySelector(messages)) { cover(child); continue; }
        child.setAttribute('inert', '');
        covered.push(child);
      }
    };
    cover(root);
    if (over) for (const other of document.querySelectorAll(`${FRAME}:not([data-record-over], [inert])`)) {
      other.setAttribute('inert', '');
      covered.push(other);
    }
    const page = document.documentElement;
    covers += 1;
    page.setAttribute('data-record-cover', '');
    return () => { covers -= 1; if (!covers) page.removeAttribute('data-record-cover'); for (const child of covered) child.removeAttribute('inert'); };
  }, [on, over, chat]);
}

/**
 * Holds one record near full screen, in a dialog or in a side pane, as chosen in Settings or in its header. All of
 * them are the same element in another place, so what is typed, read and focused stays when the place changes.
 * With `dock` on a wide screen the side pane sits beside the page, which stays in use.
 * With `over` it was opened from a chat: it stands in front of that chat and of a record behind it, and closes first.
 */
export function RecordFrame({ open = true, dock = false, over = false, onClose, onClosed, children }: {
  open?: boolean; dock?: boolean; over?: boolean; onClose: () => void; onClosed?: (opener?: HTMLElement) => void; children: ReactNode;
}) {
  const { t } = useI18n();
  const viewport = useViewport();
  const { mode, width: kept } = useRecordSize();
  const full = useRecordFull();
  const [dragged, setDragged] = useState<number>();
  const box = useRef<HTMLDivElement>(null);
  const phone = viewport < PHONE;
  const place = phone || full ? 'full' : mode;
  const beside = dock && mode === 'pane' && viewport >= DOCK;
  const docked = beside && !full;
  const width = clampWidth(dragged ?? kept, viewport, beside);
  // A chat docked at the edge stays in use beside its record.
  const at = useRef({ open: false, front: false, full: false });
  if (open !== at.current.open) at.current = open ? { open, front: over && !document.querySelector('[data-chat-window] [data-docked]'), full: over && full } : { ...at.current, open };
  const { front } = at.current;
  const from = useRef<HTMLElement>(undefined);
  // The record behind keeps the size it had.
  const close = () => {
    const shown = box.current?.closest<HTMLElement>(FRAME);
    if (shown) growsBack(shown);
    document.documentElement.removeAttribute('data-record-moves');
    withPicture(() => { setRecordFull(at.current.full); onClose(); });
  };

  const settle = useRef<() => void>(undefined);
  /** Where it stood before it changes its place. */
  const stood = useRef<DOMRect>(undefined);
  const change = (next: OpenMode, large = false) => {
    document.documentElement.setAttribute('data-record-moves', '');
    withPicture(() => {
      stood.current = box.current?.closest(FRAME)?.getBoundingClientRect();
      settle.current = holdPlace(box.current?.querySelector<HTMLElement>('[data-record-scroll]'));
      setRecordFull(large);
      setRecordSize({ mode: next });
    });
  };
  const placed = useRef(place);
  useLayoutEffect(() => {
    settle.current?.();
    settle.current = undefined;
    const before = stood.current;
    stood.current = undefined;
    const shown = box.current?.closest<HTMLElement>(FRAME);
    const same = placed.current === place;
    placed.current = place;
    if (same || !shown) return;
    shown.setAttribute('data-moved', '');
    if (!before || !mayMove()) return;
    // From the middle of its last place, and about as large as it was there.
    const now = shown.getBoundingClientRect();
    const size = Math.min(1.1, Math.max(0.6, Math.min(before.width / now.width, before.height / now.height)));
    const [x, y] = [before.left - now.left + (before.width - now.width) / 2, before.top - now.top + (before.height - now.height) / 2];
    shown.animate([{ opacity: 0, transform: `translate(${x}px, ${y}px) scale(${size})` }, { opacity: 1, offset: 0.4 }, { opacity: 1, transform: 'none' }], { duration: MOTION.slow, easing: MOTION.in });
  }, [place]);

  useCover(open && !docked, over, front);
  // The page beside the pane makes room for it, wherever the pane is in the document.
  useLayoutEffect(() => {
    if (!open || !beside) return;
    const page = document.documentElement;
    page.style.setProperty('--record-dock', `${width}px`);
    page.setAttribute('data-record-dock', '');
    return () => page.removeAttribute('data-record-dock');
  }, [open, beside, width]);
  // Opening another record from this one removes the link that had the focus.
  useEffect(() => {
    if (open && document.activeElement === document.body) box.current?.closest<HTMLElement>(FRAME)?.focus({ preventScroll: true });
  });

  const keyboard = (event: KeyboardEvent<HTMLElement>) => {
    // Menus report here too, although they sit elsewhere on the page.
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat || event.nativeEvent.isComposing
      || !event.currentTarget.contains(event.target as Node) || isWriting(event.target) || phone || event.key.toLowerCase() !== 'e') return;
    event.preventDefault();
    if (event.shiftKey) change(mode, !full);
    else change(full ? mode : nextMode(mode));
  };
  return (
    <>
      {open && !docked && createPortal(<div data-slot="sheet-overlay" data-record-veil="" className={cn('fixed inset-0 bg-black/50', front ? 'z-[49]' : 'z-[47]')} onClick={close} />, document.body)}
      {/* Never modal for the library, which would start everything over when that changes; useCover does its part. */}
      <Sheet modal={false} open={open} onOpenChange={(next) => !next && close()}>
        <SheetContent side="right" data-record-frame={place} data-record-over={over ? '' : undefined} aria-modal={docked ? undefined : true} onKeyDown={keyboard}
          className={cn('gap-0 p-0 outline-none sm:max-w-none [&>[data-slot=sheet-close]]:hidden [&>button:last-child]:hidden', PLACES[place], place === 'near' && 'sm:max-w-[100rem]', docked ? 'z-[46]' : front ? 'z-[49]' : 'z-[48]')}
          style={place === 'pane' ? { width } : undefined}
          onKeyDownCapture={(event) => {
            // Beside the page, Tab goes on to it instead of starting over.
            if (docked && event.key === 'Tab' && !isWriting(event.target)) event.stopPropagation();
          }}
          onClickCapture={(event) => {
            // What opens from a chat does not follow on the record behind it.
            if (over) return;
            const link = (event.target as Element).closest('a[href]')?.getAttribute('href');
            const id = link && new URLSearchParams(link.split('?')[1]).get('record');
            if (id) recordTrail.follow(id);
          }}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            const target = event.target as Element | null;
            // A block or a list of suggestions that is open in the text closes first.
            // So does the search inside a file.
            if (event.isComposing || target?.closest?.('[data-own-escape]') || (target instanceof HTMLInputElement && target.type === 'search' && target.value)) event.preventDefault();
            // The chat over the record closes before the record. A large one covers it, wherever the keyboard is.
            else if (!front && escapeLarge()) event.preventDefault();
            else if (!over && target?.closest?.('.chat-window')) {
              event.preventDefault();
              closeBubble();
              document.querySelector<HTMLElement>(FRAME)?.focus({ preventScroll: true });
            } else if (full && !phone) { event.preventDefault(); change(mode); }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (over) {
              const back = from.current?.isConnected ? from.current : undefined;
              if (onClosed) onClosed(back); else back?.focus({ preventScroll: true });
              return;
            }
            if (document.querySelector(FRAME)) return;
            if (onClosed) onClosed();
            else if (opener?.isConnected) opener.focus({ preventScroll: true });
            opener = undefined;
          }}
          // Focus the panel itself: Escape closes it at once and J/K move between records.
          // A focused header button would open its tooltip, which takes the first Escape.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const pressed = document.activeElement;
            const found = pressed instanceof HTMLElement && pressed !== document.body && !pressed.closest(FRAME) ? pressed : undefined;
            if (over) from.current = found;
            else if (found) opener = found;
            (event.currentTarget as HTMLElement | null)?.focus();
          }}>
          {place === 'pane' && <ResizeHandle label={t('record.resize')} width={width} viewport={viewport} docked={beside}
            onDrag={setDragged} onDone={(next) => { setDragged(undefined); setRecordSize({ width: next }); }} />}
          <div ref={box} className="@container flex min-h-0 flex-1 flex-col">
            <FrameContext value={{ phone, narrow: place === 'pane' && width < ROOMY, mode, full, change, close }}>{children}</FrameContext>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function ResizeHandle({ label, width, viewport, docked, onDrag, onDone }: {
  label: string; width: number; viewport: number; docked: boolean; onDrag: (width: number) => void; onDone: (width: number) => void;
}) {
  const last = useRef<number>(undefined);
  const move = (event: PointerEvent) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    last.current = clampWidth(viewport - event.clientX, viewport, docked);
    onDrag(last.current);
  };
  const drop = () => { if (last.current !== undefined) onDone(last.current); last.current = undefined; };
  return (
    <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label} title={label}
      aria-valuenow={width} aria-valuemin={clampWidth(0, viewport, docked)} aria-valuemax={clampWidth(viewport, viewport, docked)}
      className="group absolute inset-y-0 left-0 z-10 w-2 cursor-col-resize touch-none outline-none"
      onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={move} onPointerUp={drop} onPointerCancel={drop}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowLeft' ? 32 : event.key === 'ArrowRight' ? -32 : 0;
        if (!step) return;
        event.preventDefault();
        onDone(clampWidth(width + step, viewport, docked));
      }}>
      <span aria-hidden="true" className="block h-full w-0.5 group-hover:bg-ring group-focus-visible:bg-ring group-active:bg-ring" />
    </div>
  );
}

/** Puts the line above a title in one 48rem column over that title, while the buttons stay in the corner. */
export const OVER_TITLE = '@4xl:pl-[max(0px,calc((100cqw-50.5rem)/2))]';

/** The record's name, announced as the title of the dialog or pane. */
export function FrameTitle({ children }: { children: ReactNode }) {
  return <SheetTitle className="line-clamp-2 font-semibold text-xl [overflow-wrap:anywhere]">{children}</SheetTitle>;
}

export function FrameDescription({ children }: { children: ReactNode }) {
  return <SheetDescription asChild><div className="flex min-w-0 items-center gap-2 text-muted-foreground text-sm">{children}</div></SheetDescription>;
}

/** How records open, full screen for this one, and close. */
export function FrameButtons() {
  const { t } = useI18n();
  const { phone, mode, full, change, close } = useFrame();
  return <>
    {!phone && <>
      <div role="group" aria-label={t('record.openIn')} aria-keyshortcuts="E" className="flex shrink-0 rounded-lg border p-0.5">
        {OPEN_MODES.map((item) => {
          const Icon = MODE_ICONS[item];
          const on = item === mode && !full;
          return <Button key={item} type="button" variant={on ? 'secondary' : 'ghost'} size="icon" className="size-7" aria-pressed={on}
            aria-label={t(`record.open.${item}`)} title={t(`record.open.${item}`)} onClick={() => change(item)}><Icon aria-hidden="true" /></Button>;
        })}
      </div>
      <FrameButton label={t(full ? 'record.leaveFull' : 'record.full')} shortcut="Shift+E" onClick={() => change(mode, !full)}>
        {full ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}</FrameButton>
    </>}
    <FrameButton label={t('record.close')} shortcut="Escape" onClick={close}><X aria-hidden="true" /></FrameButton>
  </>;
}

function FrameButton({ label, shortcut, onClick, children }: { label: string; shortcut: string; onClick: () => void; children: ReactNode }) {
  return (
    <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={label} aria-keyshortcuts={shortcut}
      title={`${label} (${shortcut === 'Escape' ? 'Esc' : shortcut})`} onClick={onClick}>{children}</Button>
  );
}
