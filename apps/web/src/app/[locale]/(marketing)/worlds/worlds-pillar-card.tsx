import { ArrowUpRight, ShieldCheck } from '@tuturuuu/icons/lucide';
import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import { WORLDS_PILLARS, type WorldsPillarId } from './worlds-pillars';

export type WorldsPillarCopy = {
  name: string;
  summary: string;
  points: readonly string[];
  note?: string;
  link?: { href: string; label: string } | null;
};

const linkClass =
  'inline-flex items-center gap-1 rounded font-medium text-foreground text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

export function WorldsPillarCard({
  id,
  copy,
  className,
  children,
}: {
  id: WorldsPillarId;
  copy: WorldsPillarCopy;
  className?: string;
  children?: ReactNode;
}) {
  const pillar = WORLDS_PILLARS[id];
  const Icon = pillar.icon;
  const headingId = `worlds-${id}`;

  return (
    <section
      aria-labelledby={headingId}
      data-pillar={id}
      className={cn(
        'flex flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-elevation-1',
        className
      )}
    >
      {children}
      <div className="flex flex-1 flex-col gap-4">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-lg',
              pillar.tile
            )}
          >
            <Icon className="size-4" />
          </span>
          <h2 id={headingId} className="font-semibold text-base tracking-tight">
            {copy.name}
          </h2>
        </div>
        <p className="text-pretty text-muted-foreground text-sm">
          {copy.summary}
        </p>
        <ul className="space-y-2 text-sm">
          {copy.points.map((point) => (
            <li key={point} className="flex gap-2">
              <span
                aria-hidden="true"
                className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground"
              />
              {point}
            </li>
          ))}
        </ul>
        {copy.note ? (
          <p className="flex items-start gap-2 text-muted-foreground text-xs">
            <ShieldCheck
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0"
            />
            {copy.note}
          </p>
        ) : null}
        {copy.link ? (
          <a href={copy.link.href} className={cn(linkClass, 'mt-auto')}>
            {copy.link.label}
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
        ) : null}
      </div>
    </section>
  );
}
