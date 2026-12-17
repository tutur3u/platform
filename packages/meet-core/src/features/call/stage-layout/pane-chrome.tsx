'use client';

import { ChevronDown, GripVertical } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  type ComponentType,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
} from 'react';
import { hasOwnFullscreen, viewOfActivity } from './activity-ids';
import {
  type ActivityPresencePerson,
  ActivityPresenceRow,
} from './activity-presence';
import { useLiveActivities } from '../hooks/use-live-activities';
import { PaneWindowActions } from './activity-shell';
import { useActivityStopControl } from './activity-stop';
import { activityTone } from './activity-tones';
import type { PaneNode } from './layout-model';
import { LiveActivityHeader } from './live-activity-header';

export const PANE_HEADER_HEIGHT = 44;
export const PANE_DRAG_TYPE = 'application/x-meet-stage-pane';

export interface ActivityMeta {
  id: string;
  title: string;
  icon: ComponentType<{ className?: string }>;
}

/**
 * A pane's frame: grip, tabs (or the lone activity's title), the slot where
 * the active activity puts its status and actions, maximize and close. The
 * activities themselves render in a separate layer so moving or reshaping a
 * pane never remounts them.
 */
export function PaneChrome({
  pane,
  meta,
  headerTitles = {},
  unsaved = false,
  style,
  focused,
  current,
  hidden,
  maximized,
  reorderable,
  canMaximize,
  locked = false,
  fullscreen = false,
  onToggleFullscreen,
  onSlot,
  onFocus,
  onActivate,
  onMove,
  onMoveTab,
  onSwap,
  onToggleMaximize,
  onClose,
  onCloseForEveryone,
  onMinimize,
  onSwitcher,
  headerExtra,
  presence = [],
  solo = false,
}: {
  /** Nobody else is in the room, so closing needs no choice. */
  solo?: boolean;
  pane: PaneNode;
  meta: (id: string) => ActivityMeta;
  /** What an activity has open, shown as its title; see `usePaneHeaderTitle`. */
  headerTitles?: Readonly<Record<string, string | null>>;
  /** The active activity holds edits of this person's that are not saved. */
  unsaved?: boolean;
  style: CSSProperties;
  /** Drawn with the focus ring: the focused pane among several. */
  focused: boolean;
  /** The layout's focused pane, even when it is the only one. */
  current: boolean;
  hidden: boolean;
  maximized: boolean;
  reorderable: boolean;
  canMaximize: boolean;
  /** Following someone: the arrangement is theirs, so nothing here edits it. */
  locked?: boolean;
  /** The stage is in browser fullscreen. */
  fullscreen?: boolean;
  /** Absent where fullscreen is unavailable. */
  onToggleFullscreen?: (paneId: string) => void;
  onSlot: (paneId: string, element: HTMLElement | null) => void;
  onFocus: (paneId: string) => void;
  onActivate: (paneId: string, activityId: string) => void;
  onMove: (paneId: string, step: -1 | 1) => void;
  onMoveTab: (activityId: string, step: -1 | 1) => void;
  onSwap: (first: string, second: string) => void;
  onToggleMaximize: (paneId: string) => void;
  onClose: (activityId: string) => void;
  onCloseForEveryone?: (activityId: string) => void | Promise<boolean>;
  onMinimize?: () => void;
  /** Phone only: opens the sheet that switches between open activities. */
  onSwitcher?: () => void;
  /** Optional control rendered in the pane header (e.g. series instance switcher). */
  headerExtra?: ReactNode;
  /** Live participants currently in or following this pane's active activity. */
  presence?: readonly ActivityPresencePerson[];
}) {
  const t = useTranslations('meet.call.stage_layout');
  const active = meta(pane.active);
  const stopControl = useActivityStopControl(pane.active, active.title);
  // A live activity closes from the same X as any other: for this person,
  // or for everyone when this person runs it. While following, only whoever
  // runs it keeps the X, and it offers only the closes for everyone.
  const live = useLiveActivities();
  const liveEntry = live?.entryOf(pane.active);
  const runsLive = !!liveEntry && !!live?.canRun(liveEntry);
  const closeForEveryone = liveEntry
    ? runsLive
      ? onCloseForEveryone
        ? () => onCloseForEveryone(pane.active)
        : () =>
            live!.closeLiveActivity(pane.active).then(
              () => {
                if (!locked) onClose(pane.active);
                return true;
              },
              () => false
            )
      : undefined
    : onCloseForEveryone && viewOfActivity(pane.active)
      ? () => onCloseForEveryone(pane.active)
      : undefined;
  const stoppable =
    !!onCloseForEveryone &&
    (liveEntry ? runsLive : !!viewOfActivity(pane.active));
  const shownTitle = (id: string) => headerTitles[id] ?? meta(id).title;
  // The name of what is open gives way before the status and actions, so a
  // narrow pane never cuts those off. An activity's own name keeps its room.
  // In a narrow pane the avatars and the icon go first, and Minimize moves to
  // the switcher's sheet; on the smallest phones touch buttons narrow too.
  // Each limit leaves room for a full avatar row and every action beside it.
  const titleYields =
    !!headerTitles[pane.active] && (!!onSwitcher || pane.tabs.length < 2);
  const slotRef = useCallback(
    (element: HTMLElement | null) => onSlot(pane.id, element),
    [onSlot, pane.id]
  );
  const gripKey = (event: KeyboardEvent) => {
    const step =
      event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? -1
        : event.key === 'ArrowRight' || event.key === 'ArrowDown'
          ? 1
          : 0;
    if (!step) return;
    event.preventDefault();
    onMove(pane.id, step);
  };
  const tabKey = (event: KeyboardEvent, id: string) => {
    if (locked) return;
    const step =
      event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    if (event.altKey) return onMoveTab(id, step);
    const next = pane.tabs[pane.tabs.indexOf(id) + step];
    if (!next) return;
    onActivate(pane.id, next);
    requestAnimationFrame(() =>
      document.getElementById(tabId(pane.id, next))?.focus()
    );
  };
  const dragOver = (event: DragEvent) => {
    if (event.dataTransfer.types.includes(PANE_DRAG_TYPE))
      event.preventDefault();
  };
  const drop = (event: DragEvent) => {
    const from = event.dataTransfer.getData(PANE_DRAG_TYPE);
    if (!from) return;
    event.preventDefault();
    onSwap(from, pane.id);
  };
  return (
    <section
      aria-label={active.title}
      data-pane-id={pane.id}
      data-focused={focused || undefined}
      tabIndex={-1}
      inert={hidden || undefined}
      style={style}
      className={cn(
        '@container absolute flex flex-col overflow-hidden rounded-lg border bg-card shadow-elevation-1 outline-none',
        focused ? 'border-primary ring-2 ring-primary/30' : 'border-border',
        'focus-visible:ring-1 focus-visible:ring-ring/60',
        hidden && 'invisible'
      )}
      onPointerDownCapture={() => !current && onFocus(pane.id)}
      onFocusCapture={() => !current && onFocus(pane.id)}
      onDragOver={dragOver}
      onDrop={drop}
    >
      <header
        className={cn(
          'flex shrink-0 items-center gap-2 border-b px-2',
          titleYields &&
            '@max-lg:gap-1 @max-[21.375rem]:pointer-coarse:[&_:is(a,button):not([aria-haspopup=dialog])]:w-9',
          focused && 'bg-primary/10'
        )}
        style={{ height: PANE_HEADER_HEIGHT - 1 }}
      >
        {reorderable && (
          <button
            type="button"
            draggable
            aria-label={t('move', { title: active.title })}
            title={t('move_hint')}
            className="grid h-7 w-5 shrink-0 cursor-grab place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
            onKeyDown={gripKey}
            onDragStart={(event) => {
              event.dataTransfer.setData(PANE_DRAG_TYPE, pane.id);
              event.dataTransfer.effectAllowed = 'move';
            }}
          >
            <GripVertical aria-hidden="true" className="size-4" />
          </button>
        )}
        {onSwitcher ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            shape="pill"
            className={cn(
              'h-8 min-w-0 px-2 font-semibold',
              titleYields &&
                'min-w-14 shrink-[999] @max-lg:min-w-12 @max-lg:gap-1 @max-lg:px-1'
            )}
            aria-haspopup="dialog"
            onClick={onSwitcher}
          >
            <active.icon aria-hidden="true" className="size-4 shrink-0" />
            {titleYields ? (
              <span className="flex h-5 min-w-0 flex-wrap overflow-hidden before:h-5 before:w-0">
                <span className="min-w-0 grow basis-6 truncate before:block before:h-0 before:w-6">
                  {shownTitle(pane.active)}
                </span>
              </span>
            ) : (
              <span className="truncate">{shownTitle(pane.active)}</span>
            )}
            <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
          </Button>
        ) : pane.tabs.length > 1 ? (
          <div
            role="tablist"
            aria-label={t('tabs')}
            className="flex min-w-0 shrink items-center gap-1 overflow-x-auto"
          >
            {pane.tabs.map((id) => {
              const tab = meta(id);
              const selected = id === pane.active;
              return (
                <button
                  key={id}
                  id={tabId(pane.id, id)}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={panelId(id)}
                  tabIndex={selected ? 0 : -1}
                  aria-disabled={locked || undefined}
                  className={cn(
                    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 font-semibold text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-accent/60'
                  )}
                  onClick={() => onActivate(pane.id, id)}
                  onKeyDown={(event) => tabKey(event, id)}
                >
                  <tab.icon aria-hidden="true" className="size-4" />
                  <span className="max-w-48 truncate">{shownTitle(id)}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <>
            <span
              aria-hidden="true"
              className={cn(
                'grid size-7 shrink-0 place-items-center rounded-lg',
                activityTone(pane.active),
                titleYields && '@max-lg:hidden'
              )}
            >
              <active.icon className="size-4" />
            </span>
            {titleYields ? (
              // With too little room the name wraps to a second line, which is
              // clipped: no cut-off letters, and screen readers still get it.
              // The box's ::before holds that first line and takes no width. The
              // name's own ::before keeps it as wide as its basis, so a short
              // name asks for the room it needs to stay on the first line.
              <div className="flex h-5 min-w-0 shrink-[999] flex-wrap overflow-hidden before:h-5 before:w-0">
                <h2
                  className="min-w-0 grow basis-12 truncate font-semibold text-sm before:block before:h-0 before:w-12"
                  title={shownTitle(pane.active)}
                >
                  {shownTitle(pane.active)}
                </h2>
              </div>
            ) : (
              <h2
                className="min-w-0 truncate font-semibold text-sm"
                title={shownTitle(pane.active)}
              >
                {shownTitle(pane.active)}
              </h2>
            )}
          </>
        )}
        <div
          ref={slotRef}
          className={cn(
            'flex min-w-0 items-center justify-end gap-2 overflow-hidden',
            titleYields ? 'flex-auto @max-lg:gap-1' : 'flex-1'
          )}
        />
        {headerExtra}
        <LiveActivityHeader activityId={pane.active} title={active.title} />
        <ActivityPresenceRow
          activityId={pane.active}
          people={presence}
          className={titleYields ? '@max-2xl:hidden' : undefined}
        />
        <PaneWindowActions
          title={active.title}
          canMaximize={canMaximize}
          canClose={!locked || runsLive}
          maximized={maximized}
          fullscreen={fullscreen}
          onToggleFullscreen={
            onToggleFullscreen && !hasOwnFullscreen(pane.active)
              ? () => onToggleFullscreen(pane.id)
              : undefined
          }
          onToggleMaximize={() => onToggleMaximize(pane.id)}
          onClose={locked ? undefined : () => onClose(pane.active)}
          onCloseForEveryone={closeForEveryone}
          onMinimize={onMinimize}
          minimizeElsewhere={titleYields && !!onSwitcher}
          solo={solo}
          onStopAndClose={
            !stoppable
              ? undefined
              : solo
                ? stopControl.closeAlone
                : stopControl.stopAndClose
          }
          stopping={stopControl.stopping}
          unsaved={unsaved}
          openTitle={shownTitle(pane.active)}
        />
      </header>
    </section>
  );
}

export const panelId = (activityId: string) =>
  `stage-panel-${activityId.replace(/[^a-z0-9_-]/gi, '_')}`;

export const tabId = (paneId: string, activityId: string) =>
  `stage-tab-${paneId}-${activityId.replace(/[^a-z0-9_-]/gi, '_')}`;
