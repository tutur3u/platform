import { Check, PanelLeft, PanelLeftClose, PanelLeftOpen } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { type ComponentProps, type ReactElement, type ReactNode, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { setSidebarLayout, type SidebarMode, useSidebarLayout } from '../lib/sidebar-layout';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './single-line-menu';

/**
 * Every sidebar row shares one grid: a 2rem icon slot, then the label. The logo, nav icons, chat
 * threads and footer rows sit in the same slot, so their centres and label edges line up, and the
 * collapsed rail keeps only the slot.
 */
export const rowGrid = 'grid h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm';
export const rowColumns = (compact: boolean) => (compact ? 'grid-cols-[2rem]' : 'grid-cols-[2rem_minmax(0,1fr)]');
export const rowInteractive =
  'text-foreground/80 outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring';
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
      <span className="flex size-8 items-center justify-center justify-self-center" data-sidebar-slot="">{mark}</span>
      {!compact && <span className="min-w-0 truncate font-semibold text-lg tracking-tight" data-sidebar-label="">{title}</span>}
      {!compact && actions && <span className="flex items-center gap-0.5">{actions}</span>}
    </div>
  );
}

/** A label shown beside a row in the collapsed rail, where only the icon is visible. */
export function RailTip({ compact, label, shortcut, children }: { compact: boolean; label: string; shortcut?: string; children: ReactElement }) {
  if (!compact) return children;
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
            <span className="truncate">{label}</span>
            {shortcut && <kbd className="font-mono text-muted-foreground text-xs">{shortcut}</kbd>}
          </span>
        )}
      </button>
    </RailTip>
  );
}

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

const modeIcon: Record<SidebarMode, typeof PanelLeft> = {
  expanded: PanelLeftClose,
  collapsed: PanelLeftOpen,
  hover: PanelLeft,
};

/** The last footer row: how the sidebar shows, with Mod+B to collapse or expand. */
export function SidebarModeMenu({ compact }: { compact: boolean }) {
  const { t } = useI18n();
  const { mode } = useSidebarLayout();
  const pickedWithPointer = useRef(false);
  const [open, setOpen] = useState(false);
  const shortcut = isMac() ? '⌘B' : 'Ctrl B';
  const Icon = modeIcon[mode];
  const label = t('sidebar.layout');
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <RailTip compact={compact} label={label} shortcut={shortcut}>
        <DropdownMenuTrigger asChild>
          <button type="button" className={`${rowGrid} ${rowColumns(compact)} ${rowInteractive} max-md:hidden`} aria-label={label} aria-keyshortcuts="Meta+B Control+B">
            <Icon className={slotIcon} aria-hidden="true" />
            {!compact && (
              <span className="flex min-w-0 items-center justify-between gap-2">
                <span className="truncate">{label}</span>
                <kbd className="font-mono text-muted-foreground text-xs">{shortcut}</kbd>
              </span>
            )}
          </button>
        </DropdownMenuTrigger>
      </RailTip>
      <DropdownMenuContent
        data-sidebar-mode-menu=""
        onCloseAutoFocus={(event) => {
          // Returning pointer focus to the newly mounted rail would open it as a keyboard peek.
          if (pickedWithPointer.current) event.preventDefault();
          pickedWithPointer.current = false;
        }}
        side={compact ? 'right' : 'top'} align="start" className="w-56">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {(['expanded', 'collapsed', 'hover'] as const).map((value) => (
          <DropdownMenuItem key={value} role="menuitemradio" aria-checked={mode === value}
            onPointerUp={() => { pickedWithPointer.current = value === 'hover' && mode !== 'hover'; }}
            onSelect={() => { setOpen(false); setSidebarLayout({ mode: value }); }}>
            <Check className={mode === value ? 'size-4' : 'size-4 opacity-0'} aria-hidden="true" />
            {t(`sidebar.mode.${value}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
