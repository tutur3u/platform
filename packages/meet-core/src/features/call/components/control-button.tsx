'use client';

import { ChevronRight, Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useId,
} from 'react';
import { ControlTileButton, ControlTileSwitch } from './control-tile';

const CloseCallOverflow = createContext<(() => void) | null>(null);
/** Menu controls render as bento tiles instead of rows (the bar's More menu). */
const CallOverflowTiles = createContext(false);

/** One shape for every round call control: top bar, bottom bar and tools hub. */
export const controlButtonClass =
  'relative size-11 shrink-0 rounded-full border border-border bg-background text-foreground hover:bg-accent data-[state=open]:bg-accent';
/** A round control that carries a label from wide screens up. */
export const controlPillClass =
  'relative h-11 shrink-0 gap-2 rounded-full border border-border bg-background px-4 text-foreground hover:bg-accent data-[state=open]:bg-accent';
/**
 * One row grid for every menu row: a 20px icon slot, the label, then a
 * trailing slot. Rows are 40px tall, 44px on touch screens.
 */
export const controlRowClass =
  'relative h-auto min-h-10 w-full justify-start gap-3 whitespace-normal rounded-xl px-3 py-2 text-left font-normal pointer-coarse:min-h-11';

/**
 * The unread or waiting count: pinned to the corner of a round control, or
 * inline at the end of a menu row. Nothing renders for a zero count.
 */
export function CountBadge({
  count,
  inline = false,
}: {
  count: number;
  inline?: boolean;
}) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        'grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 font-medium text-primary-foreground text-xs',
        inline ? 'ml-auto shrink-0' : 'absolute -top-0.5 -right-0.5'
      )}
      data-slot="call-count-badge"
    >
      {count > 9 ? '9+' : count}
    </span>
  );
}

/** Closes the overflow menu that holds this control, outside one a no-op. */
export function useCloseCallOverflow() {
  return useContext(CloseCallOverflow);
}

/**
 * Renders ControlButtons as labelled menu rows that close the menu on use;
 * with `tiles`, as bento tiles for a grid.
 */
export function ControlMenuScope({
  onClose,
  tiles = false,
  children,
}: {
  onClose: () => void;
  tiles?: boolean;
  children: ReactNode;
}) {
  return (
    <CloseCallOverflow.Provider value={onClose}>
      <CallOverflowTiles.Provider value={tiles}>
        {children}
      </CallOverflowTiles.Provider>
    </CloseCallOverflow.Provider>
  );
}

/** A quiet heading above a group of menu rows. */
export function ControlMenuLabel({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      className="px-3 pt-2 pb-1 font-medium text-muted-foreground text-xs"
    >
      {children}
    </p>
  );
}

export function ControlButton({
  active,
  off,
  danger,
  attention,
  icon: Icon,
  label,
  detail,
  note,
  opens,
  onClick,
  badge,
  busy,
  locked,
}: {
  active?: boolean;
  /**
   * A device that is switched off, such as a muted microphone: the filled
   * "lit" control with its slashed icon in destructive, so the state reads by
   * shape and fill, not by colour alone. It also sets `aria-pressed`.
   */
  off?: boolean;
  busy?: boolean;
  locked?: boolean;
  badge?: number;
  danger?: boolean;
  attention?: boolean;
  icon: ComponentType<{ className?: string }>;
  label: string;
  /** Trailing value shown on menu rows, such as the current layout. */
  detail?: string;
  /** One short line under a menu row's label, such as why it is locked. */
  note?: string;
  /** The menu row opens a dialog or a side panel; it ends with a chevron. */
  opens?: 'dialog' | 'panel';
  onClick: () => void;
}) {
  const closeOverflow = useContext(CloseCallOverflow);
  const tiles = useContext(CallOverflowTiles);
  const rowId = useId();
  const row = !!closeOverflow;
  if (closeOverflow && tiles)
    return (
      <ControlTileButton
        icon={Icon}
        label={label}
        note={note}
        detail={detail}
        opens={opens}
        badge={badge ? <CountBadge count={badge} /> : null}
        busy={busy}
        active={off ?? active}
        attention={attention}
        locked={locked}
        onActivate={() => {
          onClick();
          closeOverflow();
        }}
      />
    );
  // A locked menu row stays focusable so its reason, shown under the label
  // and linked as its description, is reachable; it ignores activation.
  const rowLocked = row && !!locked;
  const described =
    [row && note && `${rowId}-note`, row && detail && `${rowId}-detail`]
      .filter(Boolean)
      .join(' ') || undefined;
  const button = (
    <Button
      aria-label={label}
      aria-busy={busy}
      aria-describedby={described}
      aria-disabled={rowLocked || undefined}
      aria-haspopup={row && opens === 'dialog' ? 'dialog' : undefined}
      disabled={busy || (locked && !row)}
      aria-pressed={off ?? active}
      className={cn(
        row ? controlRowClass : controlButtonClass,
        rowLocked &&
          'cursor-not-allowed text-muted-foreground hover:bg-transparent hover:text-muted-foreground',
        danger &&
          !row &&
          'border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90',
        // Google Meet's convention: a lit control means the device is OFF.
        // A switched-off device also gets its slashed icon in destructive.
        !danger &&
          (active || off) &&
          'border-transparent bg-foreground/15 hover:bg-foreground/20',
        attention &&
          'border-transparent bg-dynamic-orange/20 text-dynamic-orange ring-2 ring-dynamic-orange/60 hover:bg-dynamic-orange/30'
      )}
      onClick={() => {
        if (rowLocked) return;
        onClick();
        closeOverflow?.();
      }}
      size={row ? 'default' : 'icon'}
      type="button"
      variant={danger ? 'destructive' : 'ghost'}
    >
      {busy ? (
        <Loader2 className="size-5 shrink-0 animate-spin motion-reduce:animate-none" />
      ) : (
        <Icon
          className={cn('size-5 shrink-0', off && !row && 'text-destructive')}
        />
      )}
      {row ? (
        <span className="grid min-w-0 flex-1 leading-snug">
          <span>{label}</span>
          {note ? (
            <span
              id={`${rowId}-note`}
              className="text-muted-foreground text-xs"
            >
              {note}
            </span>
          ) : null}
        </span>
      ) : null}
      {row && detail ? (
        <span
          id={`${rowId}-detail`}
          className="max-w-[45%] shrink-0 truncate text-muted-foreground text-xs"
        >
          {detail}
        </span>
      ) : null}
      {badge ? <CountBadge count={badge} inline={row} /> : null}
      {row && opens ? (
        <ChevronRight
          aria-hidden="true"
          className="-mr-1 size-4 shrink-0 text-muted-foreground"
        />
      ) : null}
    </Button>
  );
  if (row) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {locked ? (
          // A disabled button fires no pointer events, so the wrapper keeps
          // the reason reachable by hover and keyboard.
          <span tabIndex={0} aria-label={label}>
            {button}
          </span>
        ) : (
          button
        )}
      </TooltipTrigger>
      <TooltipContent>{note ? `${label} · ${note}` : label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A menu row with switch semantics, such as showing the transcript panel.
 * `closeOnChange` closes the menu after the change, for rows that open a panel.
 */
export function ControlSwitchRow({
  icon: Icon,
  label,
  checked,
  onCheckedChange,
  closeOnChange = false,
  disabled = false,
  note,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  closeOnChange?: boolean;
  disabled?: boolean;
  /** One short line under the label, such as why the switch is off. */
  note?: string;
}) {
  const closeOverflow = useContext(CloseCallOverflow);
  const tiles = useContext(CallOverflowTiles);
  const switchId = useId();
  const labelId = `${switchId}-label`;
  const noteId = `${switchId}-note`;
  if (closeOverflow && tiles)
    return (
      <ControlTileSwitch
        icon={Icon}
        label={label}
        note={note}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => {
          onCheckedChange(next);
          if (closeOnChange) closeOverflow();
        }}
      />
    );
  return (
    <Label
      htmlFor={switchId}
      className={cn(
        controlRowClass,
        'flex items-center text-sm leading-snug',
        // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-accent'
      )}
    >
      <Icon className="size-5 shrink-0" />
      <span className="grid min-w-0 flex-1">
        <span id={labelId}>{label}</span>
        {note && (
          <span id={noteId} className="text-muted-foreground text-xs">
            {note}
          </span>
        )}
      </span>
      <Switch
        id={switchId}
        aria-labelledby={labelId}
        aria-describedby={note ? noteId : undefined}
        disabled={disabled}
        checked={checked}
        onCheckedChange={(next) => {
          onCheckedChange(next);
          if (closeOnChange) closeOverflow?.();
        }}
      />
    </Label>
  );
}
