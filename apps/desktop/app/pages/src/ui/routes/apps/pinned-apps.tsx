import { ArrowDown, ArrowUp, PinOff } from '@tuturuuu/icons/lucide';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuShortcut, ContextMenuTrigger } from '@tuturuuu/ui/context-menu';
import { cn } from '@tuturuuu/utils/format';
import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { AppId } from '../../../../../src/shared/apps/list';
import { appName } from '../../../../../src/shared/apps/words';
import { isMac } from '../../components/sidebar-parts';
import { useI18n } from '../../i18n';
import { AppSymbol } from './app-logo';
import { useAppActions, useApps } from './apps-api';

/** The place an app takes when it is dropped before or after the one at `over`. */
export function dropPlace(from: number, over: number, after: boolean) {
  const gap = over + (after ? 1 : 0);
  return gap > from ? gap - 1 : gap;
}

/** One item of the narrow bar: the symbol, and the name below it. */
export const barItem = 'grid w-full justify-items-center gap-1 rounded-[10px] px-px pt-1.75 pb-1.25 text-[color:var(--side-muted,var(--muted-foreground))] text-[0.6875rem] leading-3.5 font-medium outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-[current]:bg-sidebar-accent aria-[current]:text-sidebar-accent-foreground';

/**
 * The apps a person keeps in the bar. They change places by dragging, with Alt and an arrow key, or from the menu of
 * a row. It knows nothing about the page beside it, so the bar can stand in a view of its own.
 */
export function PinnedApps() {
  const { t, language } = useI18n();
  const state = useApps();
  const { open, pin, move } = useAppActions();
  const list = useRef<HTMLUListElement>(null);
  const [dragged, setDragged] = useState<AppId | null>(null);
  const [mark, setMark] = useState<{ over: number; after: boolean } | null>(null);
  const [said, setSaid] = useState('');
  /** The row that has moved keeps the keyboard, also when React draws it anew. */
  const follow = useRef<AppId | null>(null);
  const pins = state?.pins ?? [];
  useEffect(() => {
    if (!follow.current) return;
    list.current?.querySelector<HTMLElement>(`[data-app="${follow.current}"]`)?.focus({ preventScroll: false });
    follow.current = null;
  });
  if (!state) return null;

  const put = (app: AppId, place: number, keyboard = false) => {
    if (place < 0 || place >= pins.length || pins[place] === app) return;
    if (keyboard) follow.current = app;
    move(app, place);
    setSaid(t('apps.moved', { app: appName(app, language), n: place + 1, total: pins.length }));
  };
  const remove = (app: AppId) => {
    const at = pins.indexOf(app);
    follow.current = pins[at + 1] ?? pins[at - 1] ?? null;
    pin(app, false);
    setSaid(t('apps.removed', { app: appName(app, language) }));
  };
  const keys = (event: KeyboardEvent, app: AppId) => {
    const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (!by || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    put(app, pins.indexOf(app) + by, true);
  };
  const over = (event: DragEvent, index: number) => {
    if (!dragged) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const { top, height } = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > top + height / 2;
    if (mark?.over !== index || mark.after !== after) setMark({ over: index, after });
  };
  const end = () => { setDragged(null); setMark(null); };
  const alt = isMac() ? '⌥' : 'Alt ';

  return (
    <>
      <ul ref={list} className="space-y-0.5" aria-label={t('apps.pinned')}>
        {pins.map((app, index) => {
          const name = appName(app, language);
          const line = mark?.over === index && dragged && pins[dropPlace(pins.indexOf(dragged), index, mark.after)] !== dragged ? mark : null;
          return (
            <li key={app} className="relative" draggable
              onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', name); setDragged(app); }}
              onDragOver={(event) => over(event, index)}
              onDrop={(event) => {
                event.preventDefault();
                if (dragged && mark) put(dragged, dropPlace(pins.indexOf(dragged), index, mark.after));
                end();
              }}
              onDragEnd={end}>
              {line && <span aria-hidden="true" className={`pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded-full bg-ring ${line.after ? '-bottom-0.5' : '-top-0.5'}`} />}
              <ContextMenu>
                <ContextMenuTrigger asChild>
                  <button type="button" data-app={app} aria-current={state.open === app ? 'page' : undefined} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    className={cn(barItem, dragged === app && 'opacity-50')} onClick={() => open(app)} onKeyDown={(event) => keys(event, app)}>
                    <AppSymbol app={app} className="size-5.5" />
                    <span className="max-w-full truncate">{name}</span>
                  </button>
                </ContextMenuTrigger>
                <ContextMenuContent onCloseAutoFocus={(event) => { if (follow.current) event.preventDefault(); }}>
                  <ContextMenuItem disabled={index === 0} onSelect={() => put(app, index - 1, true)}>
                    <ArrowUp aria-hidden="true" />{t('apps.up')}<ContextMenuShortcut>{alt}↑</ContextMenuShortcut>
                  </ContextMenuItem>
                  <ContextMenuItem disabled={index === pins.length - 1} onSelect={() => put(app, index + 1, true)}>
                    <ArrowDown aria-hidden="true" />{t('apps.down')}<ContextMenuShortcut>{alt}↓</ContextMenuShortcut>
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => remove(app)}><PinOff aria-hidden="true" />{t('apps.remove')}</ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            </li>
          );
        })}
      </ul>
      <p role="status" className="sr-only">{said}</p>
    </>
  );
}
