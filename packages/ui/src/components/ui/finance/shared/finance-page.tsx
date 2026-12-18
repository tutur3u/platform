import { cn } from '@tuturuuu/utils/format';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Card } from '../../card';

/**
 * Sorbet page frame for Finance pages: one header with the page title, an
 * optional one-line description, the page's actions (at most one primary) and
 * an optional toolbar row such as a segmented view switch.
 */
export interface FinancePageHeaderProps {
  actions?: ReactNode;
  className?: string;
  description?: ReactNode;
  title: ReactNode;
  toolbar?: ReactNode;
}

export function FinancePageHeader({
  actions,
  className,
  description,
  title,
  toolbar,
}: FinancePageHeaderProps) {
  return (
    <header
      data-slot="finance-page-header"
      className={cn('flex flex-col gap-4', className)}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="text-balance font-extrabold text-2xl tracking-tight">
            {title}
          </h1>
          {description ? (
            <p className="max-w-2xl text-pretty text-muted-foreground text-sm">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2 *:max-sm:flex-1">
            {actions}
          </div>
        ) : null}
      </div>
      {toolbar ? (
        <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
      ) : null}
    </header>
  );
}

/**
 * One group of related content on a floating surface. Rows inside are
 * separated by hairlines, never by nested cards.
 */
export interface FinancePanelProps {
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Count or short fact shown after the title, e.g. the number of rows. */
  count?: ReactNode;
  icon?: ReactNode;
  title?: ReactNode;
}

export function FinancePanel({
  actions,
  children,
  className,
  count,
  icon,
  title,
}: FinancePanelProps) {
  return (
    <Card
      data-slot="finance-panel"
      className={cn('flex min-w-0 flex-col gap-3 p-4 sm:p-5', className)}
    >
      {title || actions ? (
        <div className="flex min-h-8 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon ? (
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground [&_svg]:size-4"
              >
                {icon}
              </span>
            ) : null}
            {title ? (
              <h2 className="truncate font-bold text-base tracking-tight">
                {title}
              </h2>
            ) : null}
            {count !== undefined && count !== null ? (
              <span className="rounded-full bg-secondary px-2 py-0.5 font-semibold text-muted-foreground text-xs tabular-nums">
                {count}
              </span>
            ) : null}
          </div>
          {actions ? (
            <div className="flex shrink-0 items-center gap-1">{actions}</div>
          ) : null}
        </div>
      ) : null}
      {children}
    </Card>
  );
}

export type FinanceStatTone = 'neutral' | 'positive' | 'negative';

const statToneClasses: Record<FinanceStatTone, string> = {
  negative: 'text-destructive',
  neutral: 'text-muted-foreground',
  positive: 'text-success',
};

/** One number people check often, with its label and a short detail. */
export interface FinanceStatProps {
  className?: string;
  detail?: ReactNode;
  /** Makes the tile a link to the view behind the number. */
  href?: string;
  icon?: ReactNode;
  label: ReactNode;
  tone?: FinanceStatTone;
  value: ReactNode;
}

export function FinanceStat({
  className,
  detail,
  href,
  icon,
  label,
  tone = 'neutral',
  value,
}: FinanceStatProps) {
  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-semibold text-muted-foreground text-xs">
          {label}
        </span>
        {icon ? (
          <span
            aria-hidden
            className={cn('shrink-0 [&_svg]:size-4', statToneClasses[tone])}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <div className="wrap-break-word font-extrabold text-xl tabular-nums tracking-tight sm:text-2xl">
        {value}
      </div>
      {detail ? (
        <div className="truncate text-muted-foreground text-xs">{detail}</div>
      ) : null}
    </>
  );

  const tileClassName = cn(
    'flex min-w-0 flex-col gap-1 p-4',
    href &&
      'transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
    className
  );

  return (
    <Card data-slot="finance-stat" data-tone={tone} className="min-w-0">
      {href ? (
        <Link href={href} className={cn(tileClassName, 'rounded-xl')}>
          {content}
        </Link>
      ) : (
        <div className={tileClassName}>{content}</div>
      )}
    </Card>
  );
}
