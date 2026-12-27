import type { ReactNode } from 'react';

/** The line with the title of a section. Every tab of Explorer uses it, so the titles are at the same height. */
export const TITLE_LINE = 'flex min-h-8 min-w-0 items-center gap-1';

/** The top of what a tab of Explorer shows: its title, a line about it, and what can be done with it at the end. */
export function SectionHead({ title, id, detail, children }: { title: string; id?: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex shrink-0 flex-wrap items-start gap-2">
      <div className="mr-auto min-w-0">
        <div className={TITLE_LINE}><h2 id={id} className="truncate font-semibold text-lg">{title}</h2></div>
        {detail}
      </div>
      {children}
    </header>
  );
}
