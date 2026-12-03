'use client';

import { ChevronDown, type LucideIcon } from '@tuturuuu/icons';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@tuturuuu/ui/collapsible';
import type { ReactNode } from 'react';

/**
 * A one-line row that keeps secondary Quiz Arena content (the board, the
 * leaderboard) out of the way while a question is live. It opens in place,
 * so a host can still check either without leaving the question.
 */
export function QuizArenaTucked({
  icon: Icon,
  label,
  summary,
  children,
}: {
  icon: LucideIcon;
  label: string;
  summary?: string;
  children: ReactNode;
}) {
  return (
    <Collapsible asChild>
      <div className="rounded-2xl border border-border">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="group flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 py-2 text-start text-sm outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition-colors"
          >
            <Icon aria-hidden className="size-4 text-muted-foreground" />
            <b className="font-bold">{label}</b>
            {summary && (
              <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs tabular-nums">
                {summary}
              </span>
            )}
            <ChevronDown
              aria-hidden
              className="ml-auto size-4 text-muted-foreground group-data-[state=open]:rotate-180 motion-safe:transition-transform"
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="px-3 pb-3">
          {children}
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
