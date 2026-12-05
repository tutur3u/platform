import type { ReactNode } from 'react';
import { MobileTopBar } from './mobile-nav';

/**
 * One page inside the project shell: a single title (the phone top bar, or
 * the desktop heading), an optional eyebrow and description, and the page's
 * actions beside the title.
 */
export function ResearchPage({
  eyebrow,
  title,
  description,
  actions,
  children,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <MobileTopBar title={title} actions={actions} />
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6 md:px-10 md:py-10">
        <header className="flex flex-col gap-1">
          {eyebrow ? (
            <p className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
              {eyebrow}
            </p>
          ) : null}
          <div className="hidden items-start gap-3 md:flex">
            <h1 className="min-w-0 flex-1 font-semibold text-2xl tracking-tight">
              {title}
            </h1>
            {actions}
          </div>
          {description ? (
            <p className="text-muted-foreground text-sm">{description}</p>
          ) : null}
        </header>
        {children}
      </main>
    </>
  );
}
