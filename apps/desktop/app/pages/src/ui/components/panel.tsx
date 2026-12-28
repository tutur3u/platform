import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useId } from 'react';

/** One titled block on a dashboard. */
export function Panel({ title, hint, action, children, className }: {
  title: string; hint?: string; action?: ReactNode; children: ReactNode; className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn('flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5', className)}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h2 id={id} className="font-semibold text-base">{title}</h2>
          {hint && <p className="text-muted-foreground text-sm">{hint}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
