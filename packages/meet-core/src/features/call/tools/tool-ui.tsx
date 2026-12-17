'use client';

import { Loader2, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import { useActivityPane } from '../stage-layout/activity-pane-context';
import { PaneHeaderExtras } from '../stage-layout/activity-shell';

type Icon = ComponentType<{ className?: string }>;

/** The one in-call action style: a pill with a 16px icon before a short label. */
export const toolActionClass =
  'h-8 gap-1.5 rounded-full px-3.5 pointer-coarse:h-11';

export function ToolAction({
  icon: Icon,
  label,
  busy,
  iconInNarrowPane = false,
  variant = 'outline',
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children' | 'size'> & {
  icon: Icon;
  label: string;
  busy?: boolean;
  /** In a narrow pane's header, shows only the icon; the label stays its name. */
  iconInNarrowPane?: boolean;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      className={cn(
        toolActionClass,
        iconInNarrowPane &&
          '@max-md:w-8 @max-md:shrink-0 @max-md:has-[>svg]:px-0 @max-md:pointer-coarse:w-11',
        className
      )}
      title={iconInNarrowPane ? label : undefined}
      aria-busy={busy || undefined}
      {...props}
      disabled={props.disabled || busy}
    >
      {busy ? (
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
      ) : (
        <Icon className="size-4" />
      )}
      {iconInNarrowPane ? (
        <span className="@max-md:sr-only">{label}</span>
      ) : (
        label
      )}
    </Button>
  );
}

export function ToolIconAction({
  icon: Icon,
  label,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children' | 'size' | 'variant'> & {
  icon: Icon;
  label: string;
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      aria-label={label}
      title={label}
      className={cn(
        'size-8 shrink-0 rounded-full pointer-coarse:size-11',
        className
      )}
      {...props}
    >
      <Icon className="size-4" />
    </Button>
  );
}

/** Shared header for every in-call side panel: icon, title and a close action. */
export function CallPanelHeader({
  icon: Icon,
  title,
  count,
  subtitle,
  closeLabel,
  onClose,
  actions,
}: {
  icon: Icon;
  title: string;
  count?: number;
  subtitle?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  actions?: ReactNode;
}) {
  // A pane's own header carries the icon, title and close; the subtitle and
  // actions join it as the activity's status and actions.
  const pane = useActivityPane();
  if (pane) return <PaneHeaderExtras status={subtitle} actions={actions} />;
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5">
      <span
        aria-hidden="true"
        className="grid size-8 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground"
      >
        <Icon className="size-4" />
      </span>
      <h2 className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-foreground text-sm">
        <span className="truncate">{title}</span>
        {count !== undefined && (
          <span
            data-slot="panel-header-count"
            className="shrink-0 rounded-full bg-muted px-1.5 font-medium text-muted-foreground text-xs tabular-nums"
          >
            {count}
          </span>
        )}
      </h2>
      {actions}
      <ToolIconAction icon={X} label={closeLabel} onClick={onClose} />
      {/* The status row spans the header under the title, so the actions
          never squeeze it in a narrow panel. */}
      {subtitle ? (
        <p className="flex basis-full flex-wrap items-center gap-1.5 ps-11 text-muted-foreground text-xs">
          {subtitle}
        </p>
      ) : null}
    </header>
  );
}
