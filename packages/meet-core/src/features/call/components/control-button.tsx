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
 * One bento tile: an icon chip over a short label, filling its grid cell.
 * Tiles that are on or pressed take the primary tint.
 */
export const controlTileClass =
  'group/tile relative flex h-full min-h-20 w-full flex-col items-start justify-between gap-2 whitespace-normal rounded-2xl border border-border/60 bg-muted/50 p-2.5 text-left font-normal text-foreground transition-[background-color,transform] duration-150 hover:bg-accent motion-safe:hover:-translate-y-px motion-safe:active:translate-y-0 motion-reduce:transition-none';
const controlTileOnClass =
  'border-primary/30 bg-primary/10 hover:bg-primary/15 [&_[data-slot=tile-chip]]:bg-primary [&_[data-slot=tile-chip]]:text-primary-foreground';

function TileChip({ children }: { children: ReactNode }) {
  return (
    <span
      data-slot="tile-chip"
      className="grid size-8 shrink-0 place-items-center rounded-xl bg-background text-foreground shadow-xs transition-colors duration-150 motion-reduce:transition-none"
    >
      {children}
    </span>
  );
}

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
  const tile = row && tiles;
  // A locked menu row stays focusable so its reason, shown under the label
  // and linked as its description, is reachable; it ignores activation.
  const rowLocked = row && !!locked;
  const described =
    [
      row && note && `${rowId}-note`,
      row && detail && !(tile && note) && `${rowId}-detail`,
    ]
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
      aria-pressed={active}
      className={cn(
        tile ? controlTileClass : row ? controlRowClass : controlButtonClass,
        tile && active && !attention && controlTileOnClass,
        rowLocked &&
          (tile
            ? 'cursor-not-allowed text-muted-foreground hover:bg-muted/50 motion-safe:hover:translate-y-0'
            : 'cursor-not-allowed text-muted-foreground hover:bg-transparent hover:text-muted-foreground'),
        danger &&
          !row &&
          'border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90',
        // Google Meet's convention: a lit control means the device is OFF.
        !danger &&
          !tile &&
          active &&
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
      {tile ? (
        <>
          <TileChip>
            {busy ? (
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
            ) : (
              <Icon className="size-4" />
            )}
          </TileChip>
          <span className="grid w-full min-w-0 gap-0.5 leading-tight">
            <span className="line-clamp-2 font-medium text-xs">{label}</span>
            {note || detail ? (
              <span
                id={`${rowId}-${note ? 'note' : 'detail'}`}
                className="truncate text-[11px] text-muted-foreground"
              >
                {note ?? detail}
              </span>
            ) : null}
          </span>
          {badge ? <CountBadge count={badge} /> : null}
          {opens ? (
            <ChevronRight
              aria-hidden="true"
              className="absolute top-2.5 right-2 size-3.5 text-muted-foreground"
            />
          ) : null}
        </>
      ) : (
        <>
          {busy ? (
            <Loader2 className="size-5 shrink-0 animate-spin motion-reduce:animate-none" />
          ) : (
            <Icon className="size-5 shrink-0" />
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
        </>
      )}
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
  const tile = useContext(CallOverflowTiles) && !!closeOverflow;
  const switchId = useId();
  const labelId = `${switchId}-label`;
  const noteId = `${switchId}-note`;
  const control = (
    <Switch
      id={switchId}
      aria-labelledby={labelId}
      aria-describedby={note ? noteId : undefined}
      disabled={disabled}
      checked={checked}
      className={tile ? 'absolute top-2.5 right-2.5' : undefined}
      onCheckedChange={(next) => {
        onCheckedChange(next);
        if (closeOnChange) closeOverflow?.();
      }}
    />
  );
  if (tile)
    return (
      <Label
        htmlFor={switchId}
        className={cn(
          controlTileClass,
          checked && controlTileOnClass,
          // oxlint-disable-next-line shadcn/no-restyle -- tile layout for the More bento grid
          disabled ? 'cursor-not-allowed' : 'cursor-pointer'
        )}
      >
        <TileChip>
          <Icon className="size-4" />
        </TileChip>
        <span className="grid w-full min-w-0 gap-0.5 leading-tight">
          <span id={labelId} className="line-clamp-2 font-medium text-xs">
            {label}
          </span>
          {note && (
            <span
              id={noteId}
              className="truncate text-[11px] text-muted-foreground"
            >
              {note}
            </span>
          )}
        </span>
        {control}
      </Label>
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
      {control}
    </Label>
  );
}
