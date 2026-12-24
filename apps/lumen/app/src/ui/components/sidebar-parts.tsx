import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { useSidebarLayout } from '../lib/sidebar-layout';

/**
 * Every sidebar row shares one grid: a 2rem icon slot, then the label. The logo, nav icons, chat
 * threads and footer rows sit in the same slot, so their centres and label edges line up, and the
 * collapsed rail keeps only the slot. `data-side` says how a part comes and goes: see sidebar-motion.ts.
 */
export const rowGrid = 'grid h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm';
export const rowColumns = (compact: boolean) => (compact ? 'grid-cols-[2rem]' : 'grid-cols-[2rem_minmax(0,1fr)]');
export const rowInteractive =
  'text-foreground/80 outline-none hover:bg-accent hover:text-accent-foreground';
export const rowActive = 'bg-accent font-medium text-accent-foreground';
export const slotIcon = 'size-4 justify-self-center text-muted-foreground';

export const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** The header: the mark in the icon slot, the title on the label edge, actions at the end. */
export function SidebarHeader({ compact, mark, title, actions }: { compact: boolean; mark: ReactNode; title: ReactNode; actions?: ReactNode }) {
  return (
    <div
      className={`grid h-9 w-full shrink-0 items-center gap-2 px-2 max-md:pr-12 ${actions && !compact ? 'grid-cols-[2rem_minmax(0,1fr)_auto]' : rowColumns(compact)}`}
      data-sidebar-header=""
    >
      <span className="flex size-8 items-center justify-center justify-self-center" data-sidebar-slot="" data-side="mark">{mark}</span>
      {!compact && <span className="min-w-0 truncate font-semibold text-lg tracking-tight" data-sidebar-label="" data-side="text">{title}</span>}
      {!compact && actions && <span className="flex items-center gap-0.5" data-side="spot">{actions}</span>}
    </div>
  );
}

/** A label shown beside a row in the collapsed rail, where only the icon is visible. */
export function RailTip({ compact, label, shortcut, children }: { compact: boolean; label: string; shortcut?: string; children: ReactElement }) {
  // On hover the labels themselves open over the rail.
  const hover = useSidebarLayout().mode === 'hover';
  if (!compact || hover) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">
        {label}
        {shortcut && <kbd className="ml-1.5 font-mono">{shortcut}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

/** Actions keep their own row in both layouts so collapsing only hides the label. */
export function SidebarAction({ compact, label, shortcut, children, ...props }: ComponentProps<'button'> & {
  compact: boolean;
  label: string;
  shortcut?: string;
}) {
  return (
    <RailTip compact={compact} label={label} shortcut={shortcut}>
      <button
        type="button"
        className={`${rowGrid} ${rowColumns(compact)} ${rowInteractive} disabled:opacity-50`}
        aria-label={label}
        {...props}
      >
        {children}
        {!compact && (
          <span className="flex min-w-0 items-center justify-between gap-2">
            <span className="truncate" data-side="text">{label}</span>
            {shortcut && <kbd data-side="late" className="font-mono text-muted-foreground text-xs">{shortcut}</kbd>}
          </span>
        )}
      </button>
    </RailTip>
  );
}

/** Between what one can do and where one can go. The eye needs it; to a screen reader it says nothing. */
export const SidebarLine = () => <div aria-hidden="true" className="mx-2 h-px shrink-0 bg-sidebar-border" />;

/** An icon-only button with its name and shortcut in a tooltip on hover and focus. */
export function IconAction({
  label,
  shortcut,
  ariaShortcut,
  side = 'bottom',
  children,
  ...props
}: { label: string; shortcut?: string; ariaShortcut?: string; side?: 'bottom' | 'right' | 'top'; children: ReactNode } & Omit<
  ComponentProps<typeof Button>,
  'children'
>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" className="size-7" aria-label={label} aria-keyshortcuts={ariaShortcut} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={side}>
        {label}
        {shortcut && <kbd className="ml-1.5 font-mono">{shortcut}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}
