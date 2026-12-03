'use client';

import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

/** Names listed before the rest collapse into "+N more". */
const SHOWN = 5;

/**
 * Who wrote the answers behind a breakdown count, on hover or focus. Only a
 * manager's report of a named question carries `names`; without any, the
 * count renders as plain text.
 */
export function AnswerNamesTooltip({
  names,
  ids,
  children,
}: {
  names?: Record<string, string>;
  ids: readonly string[];
  children: ReactNode;
}) {
  const t = useTranslations('meet.call.polls');
  const authors = names
    ? [...new Set(ids)].flatMap((id) =>
        names[id] ? [{ id, name: names[id] }] : []
      )
    : [];
  if (!authors.length) return children;
  const rest = authors.length - SHOWN;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="rounded-sm underline decoration-dotted underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>
        <ul className="flex flex-col gap-0.5">
          {authors.slice(0, SHOWN).map(({ id, name }) => (
            <li key={id} className="wrap-break-word">
              {name}
            </li>
          ))}
          {rest > 0 && (
            <li className="text-muted-foreground">
              {t('analysis_names_more', { count: rest })}
            </li>
          )}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
