'use client';

import { ChevronDown } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import type { ComponentProps, ComponentType, ReactNode } from 'react';

export type ShellLinkComponent = ComponentType<
  ComponentProps<'a'> & { href: string }
>;
export const ShellAnchor: ShellLinkComponent = (props) => <a {...props} />;

export interface SatelliteBrandProps {
  LinkComponent?: ShellLinkComponent;
  logo: ReactNode;
  appName: string;
  actions?: ReactNode;
  appHref: string;
  centralHref: string;
  className?: string;
  launcherLabel?: string;
  onAppClick?: () => void;
}

export function SatelliteBrand({
  LinkComponent: Link = ShellAnchor,
  logo,
  appName,
  actions,
  appHref,
  centralHref,
  className,
  launcherLabel = 'Open apps',
  onAppClick,
}: SatelliteBrandProps) {
  const appControl = onAppClick ? (
    <button
      data-shell-brand=""
      aria-haspopup="dialog"
      aria-label={launcherLabel}
      className="group flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 pointer-coarse:min-h-11 font-semibold text-lg tracking-tight transition hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={onAppClick}
      type="button"
    >
      <span className="truncate">{appName}</span>
      <ChevronDown
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground"
      />
    </button>
  ) : (
    <Link
      data-shell-brand=""
      className="min-w-0 truncate rounded-md font-semibold text-lg tracking-tight transition hover:text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      href={appHref}
    >
      {appName}
    </Link>
  );

  return (
    <div className={cn('flex min-w-0 flex-1 items-center gap-2.5', className)}>
      <Link
        data-shell-brand=""
        aria-label="Tuturuuu"
        className="flex size-9 shrink-0 items-center justify-center rounded-xl pointer-coarse:size-11 transition hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:group-data-[minimal-sidebar=true]:hidden"
        href={centralHref}
      >
        {logo}
      </Link>
      <span
        data-shell-brand=""
        aria-hidden
        className="h-5 w-px shrink-0 self-center rounded-full bg-foreground/10"
      />
      {appControl}
      {actions ? (
        <div data-shell-brand-actions="" className="ml-auto flex-none">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
