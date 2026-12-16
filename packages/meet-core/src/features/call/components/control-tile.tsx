'use client';

import { ChevronRight, Loader2 } from '@tuturuuu/icons';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { type ComponentType, type ReactNode, useId } from 'react';

type Icon = ComponentType<{ className?: string }>;

/**
 * One bento tile in the bar's More menu: an icon chip over a short label,
 * filling its grid cell. Tiles are plain buttons and labels because their
 * shape is not a Button variant. Tiles that are on take the primary tint.
 */
const tileClass =
  'group/tile relative flex h-full min-h-20 w-full flex-col items-start justify-between gap-2 rounded-2xl border border-border/60 bg-muted/50 p-2.5 text-left text-foreground outline-none transition duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-safe:hover:-translate-y-px motion-safe:active:translate-y-0 motion-reduce:transition-none';
const tileOnClass =
  'border-primary/30 bg-primary/10 hover:bg-primary/15 [&_[data-slot=tile-chip]]:bg-primary [&_[data-slot=tile-chip]]:text-primary-foreground';
const tileLockedClass =
  'cursor-not-allowed text-muted-foreground hover:bg-muted/50 motion-safe:hover:translate-y-0';
const tileAttentionClass =
  'border-transparent bg-dynamic-orange/20 text-dynamic-orange ring-2 ring-dynamic-orange/60 hover:bg-dynamic-orange/30';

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

function TileText({
  label,
  labelId,
  line,
  lineId,
}: {
  label: string;
  labelId?: string;
  line?: string;
  lineId: string;
}) {
  return (
    <span className="grid w-full min-w-0 gap-0.5 leading-tight">
      <span id={labelId} className="line-clamp-2 font-medium text-xs">
        {label}
      </span>
      {line ? (
        <span id={lineId} className="truncate text-muted-foreground text-xs">
          {line}
        </span>
      ) : null}
    </span>
  );
}

export function ControlTileButton({
  icon: Icon,
  label,
  note,
  detail,
  opens,
  badge,
  busy,
  active,
  attention,
  locked,
  onActivate,
}: {
  icon: Icon;
  label: string;
  note?: string;
  detail?: string;
  opens?: 'dialog' | 'panel';
  /** The count badge, pinned to the tile's corner. */
  badge?: ReactNode;
  busy?: boolean;
  active?: boolean;
  attention?: boolean;
  /** Stays focusable so its reason is reachable; ignores activation. */
  locked?: boolean;
  onActivate: () => void;
}) {
  const lineId = useId();
  const line = note ?? detail;
  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={busy}
      aria-describedby={line ? lineId : undefined}
      aria-disabled={locked || undefined}
      aria-haspopup={opens === 'dialog' ? 'dialog' : undefined}
      aria-pressed={active}
      disabled={busy}
      className={cn(
        tileClass,
        active && !attention && tileOnClass,
        locked && tileLockedClass,
        attention && tileAttentionClass
      )}
      onClick={() => {
        if (!locked) onActivate();
      }}
    >
      <TileChip>
        {busy ? (
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
        ) : (
          <Icon className="size-4" />
        )}
      </TileChip>
      <TileText label={label} line={line} lineId={lineId} />
      {badge}
      {opens ? (
        <ChevronRight
          aria-hidden="true"
          className="absolute top-2.5 right-2 size-3.5 text-muted-foreground"
        />
      ) : null}
    </button>
  );
}

export function ControlTileSwitch({
  icon: Icon,
  label,
  note,
  checked,
  disabled,
  onCheckedChange,
}: {
  icon: Icon;
  label: string;
  note?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const switchId = useId();
  const labelId = `${switchId}-label`;
  const noteId = `${switchId}-note`;
  return (
    <label
      htmlFor={switchId}
      className={cn(
        tileClass,
        checked && tileOnClass,
        disabled ? 'cursor-not-allowed' : 'cursor-pointer'
      )}
    >
      <TileChip>
        <Icon className="size-4" />
      </TileChip>
      <TileText label={label} labelId={labelId} line={note} lineId={noteId} />
      <Switch
        id={switchId}
        aria-labelledby={labelId}
        aria-describedby={note ? noteId : undefined}
        disabled={disabled}
        checked={checked}
        className="absolute top-2.5 right-2.5"
        onCheckedChange={onCheckedChange}
      />
    </label>
  );
}
