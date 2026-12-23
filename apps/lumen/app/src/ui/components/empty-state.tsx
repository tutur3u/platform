import type { LucideIcon } from '@tuturuuu/icons/lucide';
import type { ReactNode } from 'react';

/** What a page or a part of one shows when there is nothing to show, with the next step as its children. */
export function EmptyState({ icon: Icon, title, hint, page = false, children }: {
  icon: LucideIcon; title: string; hint?: string;
  /** The message is the whole page, so its title is the page's heading. */
  page?: boolean; children?: ReactNode;
}) {
  const Heading = page ? 'h1' : 'h2';
  return (
    <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed px-6 py-12 text-center">
      <Icon aria-hidden="true" className="size-8 text-muted-foreground" />
      <div className="max-w-md space-y-1">
        <Heading className="font-semibold text-lg">{title}</Heading>
        {hint && <p className="text-muted-foreground text-sm">{hint}</p>}
      </div>
      {children && <div className="flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}
