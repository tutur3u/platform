'use client';

import { Maximize2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from 'react';
import {
  ActivityPaneContext,
  type ActivityPaneValue,
} from './activity-pane-context';
import { CallPanelBoundary } from '../components/call-panel-boundary';
import { usePaneSize } from './use-pane-size';

/**
 * One activity's content, positioned over its pane's body. It stays mounted
 * while it is a hidden tab, in a pane another pane has maximized over, or too
 * small to use, so editors keep their collaboration state; it is only hidden
 * and told it is no longer active.
 */
export function ActivityLayer({
  activityId,
  title,
  style,
  visible,
  maximized,
  slot,
  canMaximize,
  tab,
  onToggleMaximize,
  onClose,
  onHeaderTitle,
  onUnsaved,
  onFocus,
  children,
}: {
  activityId: string;
  title: string;
  style: CSSProperties;
  /** The active tab of a pane that is on screen. */
  visible: boolean;
  maximized: boolean;
  slot: HTMLElement | null;
  canMaximize: boolean;
  /** Set when the pane lists its activities as tabs: this is that tab's panel. */
  tab?: { panelId: string; tabId: string };
  onToggleMaximize: () => void;
  onClose: () => void;
  /** Stable; see `ActivityPaneValue.setHeaderTitle`. */
  onHeaderTitle: (activityId: string, title: string | null) => void;
  /** Stable; see `ActivityPaneValue.setUnsaved`. */
  onUnsaved: (activityId: string, unsaved: boolean) => void;
  /**
   * Makes this activity's pane the focused one. Read in the capture phase, so
   * the first press both focuses the pane and reaches its target.
   */
  onFocus?: () => void;
  children: ReactNode;
}) {
  const t = useTranslations('meet.call.stage_layout');
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const { sizeClass, tooSmall, short } = usePaneSize(element);
  const active = visible && !tooSmall;
  const setHeaderTitle = useCallback(
    (next: string | null) => onHeaderTitle(activityId, next),
    [onHeaderTitle, activityId]
  );
  const setUnsaved = useCallback(
    (unsaved: boolean) => onUnsaved(activityId, unsaved),
    [onUnsaved, activityId]
  );
  const value = useMemo<ActivityPaneValue>(
    () => ({
      activityId,
      title,
      active,
      visible,
      sizeClass,
      short,
      maximized,
      headerSlot: slot,
      setHeaderTitle,
      setUnsaved,
      toggleMaximize: onToggleMaximize,
      close: onClose,
    }),
    [
      activityId,
      title,
      active,
      visible,
      sizeClass,
      short,
      maximized,
      slot,
      setHeaderTitle,
      setUnsaved,
      onToggleMaximize,
      onClose,
    ]
  );
  return (
    <div
      ref={setElement}
      id={tab?.panelId}
      role={tab ? 'tabpanel' : undefined}
      aria-labelledby={tab?.tabId}
      data-activity-id={activityId}
      data-size={sizeClass}
      inert={!visible || undefined}
      style={style}
      className={cn(
        '@container absolute overflow-hidden rounded-b-[calc(var(--radius-lg)-1px)] bg-card [contain:layout_paint]',
        !visible && 'invisible'
      )}
      onPointerDownCapture={onFocus}
      onFocusCapture={onFocus}
    >
      <div
        inert={tooSmall || undefined}
        className={cn('size-full', tooSmall && 'invisible')}
      >
        <ActivityPaneContext.Provider value={value}>
          <CallPanelBoundary
            reloadOnChunkFailure={
              activityId === 'board' || activityId === 'document'
            }
          >
            {children}
          </CallPanelBoundary>
        </ActivityPaneContext.Provider>
      </div>
      {visible && tooSmall && (
        <div
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card p-3 text-center"
        >
          <Maximize2
            aria-hidden="true"
            className="size-5 text-muted-foreground"
          />
          <p className="font-semibold text-sm">{t('needs_room_title')}</p>
          <p className="text-muted-foreground text-xs">
            {t('needs_room_description')}
          </p>
          {canMaximize && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 rounded-full px-3.5"
              onClick={onToggleMaximize}
            >
              {t('needs_room_action')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
