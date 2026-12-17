'use client';

import { PanelBottomClose, PanelRightClose, UsersRound } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { MeetingActionHint } from './meeting-action-hint';
import { topBarIconClass, topBarPillClass } from './top-bar-button';

export type PeopleRailOrientation = 'vertical' | 'horizontal';

const DESKTOP_RAIL_QUERY =
  '(min-width: 1024px), (min-width: 768px) and (orientation: landscape)';

function subscribeDesktopRail(onChange: () => void) {
  const query = window.matchMedia?.(DESKTOP_RAIL_QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

const readDesktopRail = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.(DESKTOP_RAIL_QUERY).matches ?? false);

/** True when the people rail sits beside the stage instead of stacked below it. */
export function useDesktopRailViewport() {
  return useSyncExternalStore(
    subscribeDesktopRail,
    readDesktopRail,
    () => false
  );
}

interface PeopleRailHeaderSlotContextValue {
  slot: HTMLDivElement | null;
  setSlot: (node: HTMLDivElement | null) => void;
}

const PeopleRailHeaderSlotContext =
  createContext<PeopleRailHeaderSlotContextValue | null>(null);

export function PeopleRailHeaderSlotProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const value = useMemo(() => ({ slot, setSlot }), [slot]);
  return (
    <PeopleRailHeaderSlotContext.Provider value={value}>
      {children}
    </PeopleRailHeaderSlotContext.Provider>
  );
}

export function usePeopleRailHeaderSlot() {
  return useContext(PeopleRailHeaderSlotContext)?.slot ?? null;
}

/** Desktop CallHeader target that hosts the collapsed people-rail restore pill. */
export function PeopleRailHeaderSlot() {
  const context = useContext(PeopleRailHeaderSlotContext);
  if (!context) return null;
  return (
    <div
      ref={context.setSlot}
      data-slot="people-rail-header-slot"
      className="contents"
    />
  );
}

/**
 * Header row rendered above the participant column or filmstrip so the hide
 * toggle never overlaps a participant tile's corner actions.
 */
export function PeopleRailHeader({
  title,
  hideLabel,
  orientation = 'vertical',
  onHide,
  autoFocus,
  onFocus,
  className,
}: {
  title: string;
  hideLabel: string;
  orientation?: PeopleRailOrientation;
  onHide: () => void;
  /** Focus the hide button on mount, as when Show replaced it. */
  autoFocus?: boolean;
  onFocus?: () => void;
  className?: string;
}) {
  const Icon =
    orientation === 'horizontal' ? PanelBottomClose : PanelRightClose;
  return (
    <div
      data-slot="people-rail-header"
      className={cn(
        'flex shrink-0 items-center justify-between gap-2 px-1 pb-1',
        className
      )}
    >
      <span className="truncate font-medium text-muted-foreground text-xs tabular-nums">
        {title}
      </span>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-7 shrink-0 pointer-coarse:size-11"
        aria-label={hideLabel}
        title={hideLabel}
        autoFocus={autoFocus}
        onFocus={onFocus}
        onClick={onHide}
      >
        <Icon aria-hidden="true" className="size-4" />
      </Button>
    </div>
  );
}

/** Button that restores a collapsed participant column or strip. */
export function PeopleRailRestoreButton({
  label,
  onShow,
  autoFocus,
  onFocus,
  className,
}: {
  label: string;
  onShow: () => void;
  autoFocus?: boolean;
  onFocus?: () => void;
  className?: string;
}) {
  return (
    <MeetingActionHint label={label}>
      <button
        type="button"
        aria-label={label}
        className={cn(topBarPillClass, 'font-medium text-xs', className)}
        autoFocus={autoFocus}
        onFocus={onFocus}
        onClick={onShow}
      >
        <UsersRound aria-hidden="true" className={topBarIconClass} />
        <span className="max-2xl:sr-only">{label}</span>
      </button>
    </MeetingActionHint>
  );
}

/**
 * Portals the restore pill into the desktop CallHeader slot when available so
 * hiding the people rail gives the stage full width; keeps the in-flow pill
 * on mobile viewports, during stage fullscreen, or when rendered standalone.
 */
export function PeopleRailRestore({
  label,
  onShow,
  allowHeader = true,
  autoFocus,
  onFocus,
  inlineClassName,
  inlineSlot,
}: {
  label: string;
  onShow: () => void;
  allowHeader?: boolean;
  /** Focus the restore button on mount, as when Hide replaced it. */
  autoFocus?: boolean;
  onFocus?: () => void;
  inlineClassName?: string;
  inlineSlot?: string;
}) {
  const desktopRail = useDesktopRailViewport();
  const headerSlot = usePeopleRailHeaderSlot();
  const button = (
    <PeopleRailRestoreButton
      label={label}
      onShow={onShow}
      autoFocus={autoFocus}
      onFocus={onFocus}
    />
  );
  if (allowHeader && desktopRail && headerSlot) {
    return createPortal(button, headerSlot);
  }
  return (
    <div data-slot={inlineSlot} className={inlineClassName}>
      {button}
    </div>
  );
}
